# The node

![The node in the simple view](img/simple.png)

Everything is on one node. From top to bottom:

- **The rail**: buttons for attaching images, video, audio and LoRAs, plus the
  cast, presets, the gallery, settings and **Stagehand**.
- **The prompt box**: your prompt, with attached files cited by `@` name.
- **The pills**: duration, aspect, resolution and the sampler row. The model
  pill says which family and checkpoint this render lands on.
- **Render**.

Drop the node, type, press Render. That is the whole workflow.

## Attaching files

Type `@` anywhere in the prompt. The menu lists what is already attached
first, then the cast, the cast library, piece references and your input
folder. Picking a file that isn't attached yet attaches it.

The rail buttons open the gallery. **Renders** and **Inputs** choose where to
look, and the row beside them which type: videos, stills or images, audio, or
all of them. Click one file and Shift-click another to pick everything between
them, as far as there are slots.

It opens where you last were, on any node: the same source, type and folder, at
the file you had scrolled to. Each type keeps its own folder and place, so
switching between stills and videos does not lose either. When renders have
landed since, a button offers the newest. The rail's image, video and audio
buttons open their own type, in whichever of Renders and Inputs you used last.

The folders are down the left. The panel button folds them away, and the same
list then opens from a button in the bar. A folder is a directory on disk and
nothing else: the "+" makes one, dragging a thumbnail onto one moves the file
there, and one you delete from a terminal is gone on the next listing. An empty
one you made by mistake has a *Remove shelf* under the list; a folder with
anything in it is a file manager's job. **Organize** marks several files to
move, download or delete.

![Two references cited in a prompt](img/mentions.png)

Every attachment gets a colour, and its chip in the sentence wears the same
one. Citing a file by name in the prompt matters: the models here don't take
free text plus a pile of images, they take structured prompts where each
reference is addressed, and writing `use @img-1 for their face` is what lets
the compiler build that structure for you.

### Scope: what a reference contributes

Each reference chip has a scope dial that narrows what the file is for:

| Kind | Scopes |
|---|---|
| Image | `full`, `person`, `object`, `scene`, `style`, `action` |
| Video | the image scopes, plus `camera`, `edit`, `continue` |
| Audio | `full`, `voice`, `music`, `ambience`, `copy` |

On `person`, "them from @img-1" stops dragging that image's background,
palette and pose along with the face. `action` is the opposite cut: the
action alone, carried onto whoever the prompt puts in the shot - a clip lends
the whole movement, a still lends its pose. On a clip, `camera` borrows the
camera move without the people in it, `edit` means "change something in this
footage", and `continue` picks up where the clip ends.

### Trimming, and picture vs sound

Video and audio chips open a segment editor: scrub, drag the handles, or
slide a fixed-length selection along the waveform. Three buttons decide what a
video contributes: picture and sound, picture only, or sound only. A clip
attached for its sound alone scopes with the audio dial, since there is no
picture left to narrow.

### Editing a picture: crop, turn, mirror, cut out

Every picture and clip wears a pen. Press it - on a chip, on a picker cell,
on a clip card, on a pre-stage chip - and one editor opens on the source
file: drag a window over the part that is the reference (one subject off a
sheet of four), resize it by its corners, lock it to the shot's shape, turn or
mirror the picture under it, and on a still, switch the scissors on to lift
the subject off its background - click the subject you mean, shift-click what
should go, and the window shows the cutout as it will be used. A clip gets a
scrub bar so the window can be checked across the segment.

The file on disk is never touched. The framing is kept on the chip, survives
reloading the workflow, and is applied wherever the file is read - as a
reference, a start or end frame, a guide, a clip card on the strip, a picture
in the pre-stage, or a RefMod being kept. A cutout is built once as a plate,
with the source and the clicks remembered so the editor opens on the
photograph again. Thumbnails show the picture as edited, and a canvas that
follows a picture follows its window.

Cutting out runs in the picker, not in a render. With only BiRefNet installed
it grabs the most prominent subject automatically; SAM 3 is what the clicks
ask. Files for both are in [models.md](models.md#cutouts-and-the-faces-pass);
with nothing picked under the weights control, the first of each the install
has is used.

## The cast

A reference is a file. A subject is who is in the video, and the two are kept
apart. People are **cast**, not attached: press Cast on the rail, name them,
and hang files on them - a face from a few stills, a walk from a clip, a voice
from an mp3, or footage they take somebody's place in.

Then write with them: `@anna walks in and looks at @ben`. Citing a subject
carries their files into that shot, so a shot that never names them doesn't
pay for their pictures. A name and a description with no files behind it is a
valid subject too, and it is what keeps a character consistent from shot 1 to
shot 9.

Under the name and description, an open member lists how they look one thing
to a row: face, hair, build and clothing for a person to start with, and
**+ add a feature** for anything else. **Refine** beside it asks the refiner's
model for whatever your words leave open: you write "a 60 year old bearded
lighthouse keeper", and it fills in the beard's colour, the coat, the build
and the cap, one row each. Rows you wrote stay as they are. The rows Refine
wrote are set in italics until you type over one; press Refine again and
those are written afresh. It uses the same model, server and settings as the
prompt's Refine, and sends the member's pictures, if they have any, so its
rows agree with them. The rows go with the member everywhere they are named:
into H3's subject definitions, and, after the description, into a still and
into the caption families' refiners. A model that is given no picture of them
knows only those words, so the more is decided there, the more alike they come
out from one render to the next. A member's page in the cast library has the
same rows and the same Refine, under **How they look**.

Hanging a file on a cast member sets its scope dial for you.

The cast shelf starts folded - on the Creator and the PreStage alike, and in
both fullscreen views - and nothing opens it but you: press Cast on the rail,
or click a name in the prompt to open the shelf on that member. Folded, the Cast tool wears the
number of people cast, and the number turns amber when one of them is not in
the prompt or has a file muted - hover it for which. A member's files are
listed on the shelf, under their name, and not on the reference row above the
prompt: that row is the files you attached yourself. Open the shelf to see
everything the shot carries.

Each file on a member has its own menu, from its tile. At its head is a line
for what the file shows of them - "her face, front-lit", "the green coat",
"the golf swing" - which is written after that file's label in the subject
definition, so the model knows which picture is which and what the clip is
of. Under the roles is the size the file is encoded at, `match` or `max`, the
same choice the reference card offers, and it is kept with the member: a
member taken out of the cast library comes back with each picture at the size
it was kept at. A tile wears a small `max` when it is encoded at full detail
and a dot when words are attached to it.

Under that line is a second one: the words the file **wakes on**. Leave it
blank and the file comes with the member into every shot that names them.
Write `hat, cap` on the plate of the red hat and it is in a shot only while
the sentence says one of those words - at the start of a word, so `smok` on
a smoking sheet wakes on "smoking", "smokes" and "smoke", and `hat` wakes on
"hats" but not on "what". This is how a
character with thirty plates - costumes, props, action sheets, a reel per
gesture - is written as a sentence: "@vera, in her hat, lights a cigarette"
brings the face, the hat and the smoking sheet, and leaves the other
twenty-seven out, under the nine-picture cap. A file the sentence names
outright (`@img-3`) is awake whatever its words, a muted file stays muted
whatever the sentence says, and a `{hat|cap}` wakes the plate the seed picks.
On the shelf a waiting file's tile is greyed, and lights when the sentence
says its word; the word that woke it is underlined in the member's hue in the
sentence, and a member every one of whose plates is asleep is refused by name
with the words that would wake one. The tile wears the ring hollow. The words are kept with the member in the cast
library and follow a picture onto its RefMod.

A member's file is muted from its tile's menu (*Mute @img-1*, and *Bring
@img-1 back*). A muted file on the shelf has a dimmed thumbnail and a mute
badge. Its claim stays on the member, but it is not sent to the model. Deleting the last
mention of a name mutes what it brought; writing the name back - typed, pasted,
undone, picked from the prompt menu or pressed on the shelf - brings it live
again, within the usual reference limits. A name still written whose file is
muted was muted on purpose, and a second mention leaves it so; the tile's
menu is the way back, and the row's mute switch for a file you attached or a
shared pool file. Reopening
a saved workflow changes no mute. If every source of a cited member is
unavailable, untouched default rows such as face and hair do not count as a
description: enable a source or give the member an actual description before
rendering.

A member can also **wear a LoRA**. On the open card, under the tiles, the
line `wears` holds the LoRAs hung on them - `+ LoRA` opens the LoRA manager
on the member's own stack - and each chip says the file, its weight and its
trigger words. A LoRA on a person goes on the model in every shot that names
them and no other, with its trigger words put in front of that shot's prompt;
a shot that never cites them is not patched with it. The chip's menu holds
the trigger words and a weight slider, a mute, and the way off; *Set up in the
LoRA manager* reaches the full card - the wide weight range, which checkpoint
it claims, the words its sidecar suggests. A member with a LoRA and a trigger
word and nothing else is a valid member: the definition line binds their label
to the word (`<Subject 1> is the person, ohwx anna`). A shot's own stack entry
for the same file wins over the member's, the way it wins over the piece's.
The LoRA is kept with the member in the cast library, weight and words
included, and comes back with them into any piece; the library's own sheet
edits it under *Wearing*.

To have somebody perform an action the way another person does it, hang the
clip or still of that person on them as "their action comes from this", and
say what the action is on the tile. (The blob and the prompt keep the guide's
own word for it, `motion`.) The definition then reads "whose appearance comes
from Picture 1 and whose motion comes from Video 1 (the golf swing)", and the
retention line says the movement is followed. Several files are several
actions - the swing on a clip, the smoking gesture on a sheet - and each can
wake on its own words.

### Saved references (RefMods)

A picture's reference tokens ride through every sampling step, and a member
built out of three stills at `max` is several thousand tokens. The **ledger**
under a member's tiles says what their looks cost a render — *Encoded on every
render · MiniMax H3 · 2 pictures + 1 clip at max · ≈8,200+ tokens* — and
offers *Save as RefMod*. A RefMod is a reference encoded once and kept as a
file: the saved-latent format
[ComfyUI-MiniMaxH3Mod](https://github.com/Luisacaotica/ComfyUI-MiniMaxH3Mod)
reads and writes, so a character made or downloaded there works here and one
saved here loads in their nodes. Their newer *bundles* (format 5) read too:
a one-reference bundle is a RefMod like any other, and a bundle of several
is split into its members when it is imported — `anna-1`, `anna-2`, … — and
one member is cast out of all of them. Going the other way, a member with two
or more H3 RefMods has *Download as one bundle* in their saved references'
menu, which hands out the one file that pack's loader takes for a character.

**A mod is for one family.** A latent belongs to one VAE: an H3 mod is a
tensor in the H3 video VAE's space and means nothing to Flux 2 Klein, whose
references are Flux 2 VAE latents. So the picture stays the member's look,
and it *carries* its saved renditions, one per family that keeps them —
`refmods/cast/anna` for H3, `refmods/cast/anna.flux2` for Klein — and the
family rendering the picture reads the one in its own space, or encodes the
picture as it always has. Nothing about that is chosen at render time by
anyone: a clip on an H3 piece reads the H3 mod, a chat still drawn on Klein
reads the Klein mod, a family with neither reads the picture. The save menu
is a section per family this machine can encode for (the piece's own first,
the others by the VAE remembered in their weights controls), each row naming
what it would cost there; a tile wears *mod* when it carries one for the
piece's family, and the shut line's amber count is that family's. Families
that keep none — Ideogram is an API, LTX 2.5 reads one composited sheet per
card — are not offered. With more than one family's VAE picked the menu
leads with *Every family*: the same pictures through each VAE, one job after
the other. A picture framed again forgets its renditions: they were latents
of the old window.

**Downloaded Klein sets.** The Flux 2 Klein files on malcolmrey's browser
(`fk9_<name>_v1_refmod.safetensors`) are picture *sets* — a batch of twenty
or so latents of one person, made by his `ComfyUI-Flux2Klein9Mod` — and
they read here as one RefMod of that many members (DainamoLabs'
`ComfyUI-FluxKleinRefMods` files too). Dropped on the Cast tab's Import they
cast a member as an H3 mod does; on a Klein still that member's set rides in
as one reference slot, every member chained onto the conditioning the way
both Klein packs apply it, costing every member's cells. On an H3 clip the
same member is their words — a Klein latent is nothing to H3, and the render
says so by name rather than reading it.

The menu's shapes, and what each costs:

* **One file — everything stacked.** Every still and clip in their looks,
  each pooled to a 16×16 grid, laid end to end as one *video* RefMod — which
  is what that pack's own `vanellope_example` is (four photos and three clips,
  44 frames). One portable file that includes their motion, cited as one
  `<Video n>`. Not a budget move: a still is 64 tokens, a clip is six frames
  of them, and the whole is fitted under 5,120 by thinning the clips.
* **Compressed**, per picture: the encode pooled to a 48-grid and refined
  against it, a few hundred tokens — 432 for a 3:4 portrait. Renders like
  Full at under half the cost. Pooled any further a face comes back with
  colour stains (the sibling pack's 16-grid is 48 tokens for that portrait,
  and unusable for a person), which is why the grid is where it is.
* **Full**, per picture: the encode at a 1024 short edge, about a thousand
  tokens. On Flux 2 Klein the same two rows are the family's own numbers — a
  1 MP picture is a 64×64 grid there and every cell is a token, so Full is
  4,096 and Compressed (a 32-grid) a quarter of it.

  On H3, both rows keep a member's **clips first**, each as its own file —
  Compressed pools a clip's frames to a 32-grid (about 860 tokens for six
  frames of a 16:9 clip), Full keeps the 768 encode — and then their stills,
  so one pick saves every look. The row's count includes the clips.
* **Each clip — its own file.** A clip kept for how they look in it: 22
  frames over its first eight seconds, encoded whole at the 768 reference
  canvas and kept as one *video* RefMod, cited as one `<Video n>` and read
  off the file instead of decoded every render. About two thousand tokens
  for a 16:9 clip.
* **Each clip — for its motion.** A clip kept for how they move: 56 frames
  over up to fifteen seconds, each pooled to a 16-grid, the fit leaning
  toward the cells that move (a moving cell weighs up to about twice a still
  one). Around 450 tokens for a 16:9 clip; the look goes soft, which their
  pictures make up for. This is the sibling pack's own motion recipe (56
  frames, 16×16) and the shape issue #53 asked for. H3 only, like the row
  above: a still family has no time axis.

Every clip, whichever row keeps it and in a stack too, is read as a whole
run H3's reference path takes (5, 22, 39, 56 … frames) chosen *before* the
frames are picked, so the picks run from the first frame read to the last
and a clip shorter than the count gives its longest whole run instead of
losing its end. Latent frames that repeat the one kept before them — a
held pose — are left out of the file before it is pooled, since each costs
a whole grid of tokens; the render log says how many a clip kept and what
it measured. The route takes `thin: 0` to keep every frame, and `capture:
"motion"` for the sibling pack's frame-difference capture, which nothing in
the UI offers yet.

Either way the render reads the latent off the file and shows the model a
picture decoded from it as the label it cites.

The per-picture shapes hang the mod on the picture: the member's looks, the
handles in the prompt and the words on each file are untouched, and the
ledger reads *Saved as a RefMod · MiniMax H3 · compressed · 432 tokens ·
refmods/cast/anna* with *Download* and *Show in library* beside it. The
stack is the exception, as it always was: one file in the place of every
still and clip, and the pictures leave the piece unless another member or a
hand-written `@handle` still needs them. A mod tile wears `mod` where a
picture's would wear `max`, and its menu hands out the `.safetensors`. A shut
line shows the cost too, amber once every look is a mod.

**Importing a RefMod is casting them.** A RefMod is a character, so a
`.safetensors` dropped on the **Cast** tab's Import — or the picker's RefMod
tab — lands in `models/refmods` and a member is made out of it on the spot,
named after the file and described from its header, and their page opens —
*Cast @name into this piece* is at its foot. Importing the same file twice is
still one member. The last row on the left of the Cast tab is
*Saved references*: every RefMod on the machine, what each costs, which members
are built out of it. A stray one's menu casts it (or opens their page), hangs
it on an existing member, downloads it, renames or moves it (members follow),
rewrites the description in its header, or deletes it. A member's own page lists their
files as rows — role, filename, words, and how each is encoded — with the same
ledger under them, and *Pick a saved reference* attaches a mod already on the
machine. The picker's **RefMod** tab has the same import.

What a mod is not: a concept extractor. Pooling keeps colour, build and large
structure and loses fine detail, and nothing about it stops identity, clothing
and background mixing any more than a picture does — that is still what the
member's words and `takes` are for. Audio mods are not taken; a voice is bound
as a file. Saving for a family needs that family's VAE picked in its weights
control; a mod made elsewhere needs nothing. A mod file on its own is a
reference only where its family renders — a member built out of an H3 mod
alone is their words in a Klein still, since a still family loads its
pictures by name and a mod is a latent.

A cast member can be swapped for another with *Recast from library* at the foot of their card: the
replacement takes over their clips, their slot in the cast order, and every
sentence that named the old name is rewritten to the new one. Removing a
member removes only what they were built out of (their pictures, voice,
movement clips); footage they were cast into stays attached.

## Screens

When a shot has a phone, a tablet, a laptop, a monitor or a TV in it that
should show something specific, press **Add screen** on the rail and pick the
picture or clip it should show. The screen gets a handle, `@phone-1` or
`@laptop-1` after its device, and you write it into the prompt where the screen
is, the way you cite an attachment: "a woman holds up her phone; the screen
shows @phone-1". Typing `@` offers it. Nothing is added to the prompt for you,
so a screen the prompt never cites is refused with a warning under the box.
Changing a screen's device renames its handle, and the prompt with it.

The model never sees your file. It is shown a flat green placeholder where you
cited the screen, and after the render the screen pass finds the green in every
frame and puts your file on it. Text on the screen comes out as sharp as the
file itself, even on a fast, low-resolution render.

Press a screen's chip to set it up. The pair at the top of the popover is the
whole idea: what the model is shown on the left, what replaces it on the
right. Under it:

- **Device** sets the placeholder's shape, from a tall phone to a 16:9 TV, or
  any ratio up to 4:1 as **Custom**.
- **Fit** fills the screen and crops what overhangs, fits the whole file in
  with black bars, or stretches it.
- For a clip: where it **starts**, what happens **if it runs out** (hold the
  last frame, loop, or go back to the first), and whether it keeps playing or
  starts over **at a cut** the model makes inside the shot.

A shot can have two screens. The second is keyed in a second colour, so the
two can be told apart. Anything that passes in front of a screen (a hand, a
person walking by) stays in front of it. H3's own dynamic island stays on top
of a phone screen; its home bar is covered.

Screens work on MiniMax H3 and on every still model, as well as that model
reads pictures ([families](families.md)). Each screen is one more reference. They are not
available on LTX 2.5, whose references ride as one sheet, or on a pass that
merges several cards.

The placeholder's colour and markers are a setting (**Settings → Rendering →
Screens**). Plain green is the default and came out cleanest. White with a
marker grid follows a screen better while something covers most of it for a
long stretch. **Screen files** there can also keep the raw render and an
overlay of what the pass saw, beside the finished file, for when a screen comes
out wrong.

## Spoken lines

Close a quote in the prompt and a small menu opens:

- **Spoken** turns the words into an actual line of dialogue, in the exact
  form H3 was trained to voice. You pick who says it (from the cast, or a
  description typed on the spot), in which language, and how: says, asks,
  replies, whispers, shouts, sings, or an off-screen voiceover.
- **Written in the picture** leaves the quotes alone, because plain double
  quotes are already how you ask for a sign, a banner or a subtitle.

A spoken line is drawn with a rule down its left edge in the speaker's colour
(dashed for a voiceover). Press it to edit the words, the speaker, the
language or the delivery, or to turn it back into on-screen text.

## Variations

Braces holding alternatives separated by bars are one prompt that can become
many videos:

```
@anna walks {along the beach|through a mansion} {at dawn|at dusk|at night},
{medium shot|close-up}, and {laughs|frowns}
```

The seed decides. Every render picks one alternative from each group, the
same seed always picks the same ones, and rolling the seed (the seed pill's
`randomize` does it on every render) is what asks for a new combination.
Groups nest - `{on the beach {in the shade|in hard sun}|in a mansion {at
night|by day}}` - an alternative may be empty (`{|, smiling}` sometimes adds
the smile), and a cast member or a file is an alternative like any other word:
`{@anna|@ben} turns to the camera` casts whoever is picked, and only their
files ride into the shot. A file named only inside an alternative the seed
passes over is muted for that render, and its chip on the reference row is
greyed to say so. A brace pair with no bar in it is ordinary text.

The box shows the choice as you type: the braces and bars take the accent
colour, and the alternatives this seed passes over fade, so what stands at
full strength is the shot the next Render makes. **What the model reads**
shows the finished prompt with the choice made.

On a timeline every card chooses on its own, so one sentence on three cards
gives three scenarios; a card retaken on its own seed chooses on that seed.
A group in the global prompt is chosen once for the whole piece, because the
standing description is one description. Refine keeps every group and may
expand the alternatives inside it; a rewrite that quietly settled a choice is
reported under the panel, like a dropped quote.

## Refine

The **Refine** button rewrites your sentence into the long, structured
description the target family was trained on, and puts the result in an
editable box under the prompt. It is a button rather than a queue-time step so
you see what the model will read before minutes of sampling. Everything you
named survives the rewrite; quoted words are checked mechanically and carried
through verbatim.

Two ways to run it, chosen in the refiner's settings:

- **This ComfyUI**: a small Qwen3-VL text encoder loaded in-process, evicted
  like any other model when the sampler needs the VRAM. See
  [models.md](models.md#the-refine-button) for the file.
- **A server**: any OpenAI-compatible endpoint - LM Studio, Ollama, llama.cpp
  (alone or behind llama-swap), vLLM, or a hosted API with a key. The key is stored server-side on your
  machine, never in the browser or a workflow file. "Eject when done" asks a
  local server to unload the model as soon as the rewrite is in, so the
  sampler gets the memory back (LM Studio, Ollama and llama-swap know how; a
  lone llama.cpp server or vLLM keeps it). Reasoning is asked off; a build that thinks
  anyway (Ollama's Qwen3-VL tags do) needs a larger reply length than the
  default, or it spends the whole reply on the trace and returns nothing.

### Your own prompting

Put a `.md` file in the node's `creator/skills/` folder and the refiner's
settings offer it by name, either added to the built-in prompting or replacing
it outright. A file can pick its mode in its own frontmatter (`mode:
replace`). Agent skill packages (`.skill`) go in the same folder.

## The pre-stage

The pipeline eats stills: start frames, end frames, references. The
**pre-stage** pill spawns a second card that generates them on the same
canvas, with any of the stills families (Krea 2, Ideogram 4.0, Qwen Image
Edit, Flux 2 Klein) or H3 itself. Its result card writes the finished still
straight into the shot as a start frame, end frame or reference, or back into
the pre-stage as the next edit's subject. With an edit model, **Edit again** on
the result is one press, and editing the edit is most of what an edit model is
for.

A finished render, still or clip, is only the picture. Point at it for its tools:
Gallery, Download, Restyle or Edit again, and on a still **Use as** start, end or
reference. The number among them is how long it took, loading included; press it
to see the render on its own as well.

One Queue runs both cards; an untouched pre-stage is a cache hit and doesn't
re-render.

## Stagehand

**Stagehand** at the right end of the rail opens a conversation about the
piece: say what you want and it makes it while you watch, a picture as much as
a film. It is the same Stagehand as in the [timeline](timeline.md#stagehand)
and the [blockout bench](tools.md#stagehand), with the same conversation.

- On the **Shot** rail it works on the film: the shot's text, its length, the
  cast, the film's text, LoRAs and styles, and more shots if you ask for them.
- On the **Pre-stage** rail it makes pictures there. A picture stays on the
  pre-stage; it goes on the cast, or becomes a shot's start frame, end frame
  or reference, only when you ask for that. A pre-stage with no Shot beside it
  has the button greyed out.

Stagehand is told only what is on the screen you are on: on the pre-stage, its
prompt, model, the pictures loaded into it and the picture it shows; on the
Shot step and the timeline, the film; on the blockout bench, the open shot and
its set. A film you left loaded is not mentioned while you ask for a picture
on the pre-stage. It reads the rest of the node when you refer to it ("put it
on shot 2", "what is the film about?").
- The node has no undo of its own, so after a message the window offers
  **Undo what it did**, which puts the piece back as it was before that
  message.
- Editing the node waits while it works. **Stop** ends it at once.

The window floats over the node, the timeline and the blockout bench, and
stays under the file picker and other dialogs. Drag it by its title, size it
from its corner, or pick a shape in its header: **Float** or **Dock to the
side** (full height on the right). **Minimise**
folds it into a pill in the corner that says whether it is working; **Close**
hides it and it keeps working. The shape and place are remembered by this
browser, not saved in the workflow. Only one Stagehand window is open at a
time: opening another piece's closes this one.

### Pictures and clips

**+** in the message box opens the pack's file picker over your inputs and
renders; a file can also be dropped on the window or pasted, which uploads it
first. A message carries up to four pictures or clips. They are named a1, a2
and on, so you can say "swap the man in a1" or "continue from a2".

A model on llama.cpp or vLLM watches a clip as video, a few frames a second
and without sound. Elsewhere, including a model in ComfyUI, it is given eight
frames of it. Ask it to watch a take of a shot or the finished film and it
does. It can put a clip on a shot, to continue from or as a reference.

A picture it makes is a card: **Start**, **End** and **Reference** put it on
the film, and **Retake** asks for another.

### Checking its work

Ask Stagehand to check a picture or a take ("is p2 right?") and a separate
request that sees only the result, the references and what you asked for lists
what is missing or wrong. Where something fails you are asked what to fix, or
to keep it; nothing is made again unless you choose it. **Check its work**
among the chips (see below) has every picture it makes checked without asking,
and the new shots and the joins that continue after a render started from its
render card. It is off until you turn it on, and this browser remembers it.
The check can be wrong in both directions, so look for yourself.

### Personas

A persona is somebody Stagehand works as: a director or a photographer with a
way of working, a kit and a taste of their own. Four ship: **Vera**, a
documentary photographer; **Marcus**, a studio and fashion photographer;
**Ines**, a director of quiet drama; and **Jun**, a genre and music-video
director. You make your own in the Library tab under **Personas**, or ask
Stagehand for one ("make me a photographer who shoots night streets on fast
film").

The persona button in the message box (**No persona**, or **As Vera**) opens a
chip per persona. Press one to attach it; press it again to take it off. A
persona is attached on this machine, not in the workflow, and stays attached
in every conversation until you take it off. The change counts from your next
message.

A persona has:

- a **card**: how they work, write and speak, written to them ("You ...");
- a **kit**: their camera, lenses, stock or grade, light and movement, a line
  each. The kit is the persona's own and is not linked to library entries;
- **what they judge a result by**, and what they reject;
- **memory of their own**: what you correct while they are attached is saved
  for that persona alone and listed on their page and in the Memory panel.

With a persona attached, Stagehand writes more freely: what you leave open
(framing, lens, light, mood) it decides from the persona's kit and taste and
writes out in full. It answers in the persona's voice. It still makes a
picture, changes the film or offers a render only when you ask.

The persona also judges what it made. After each picture, and after a render
started from its render card, a separate request shows the persona the result
without the conversation and asks what they think. Their words appear in the
conversation. Where they would make it again you are asked, with their change
as an option; nothing is made again unless you choose it. **Judging** on a
persona's page turns this off for that persona. It is independent of **Check
its work**, which looks for faults and leaves taste out.

Edit a persona's card or kit and send the next message to try the change. A
shipped persona can be edited too; **Reset to the shipped one** puts it back.
Personas live in the user directory, in `continuity/stagehand/personas.json`.

### Questions

Where a choice is yours, Stagehand asks it as a card with options. Pick one,
several where it says so, or type your own answer. The film is not locked
while a question waits.

### What it can change

Besides the film's text, shots, cast, LoRAs, library entries and pictures, Stagehand
reads the node's settings and, on the Shot tab, changes them: the frame's shape
and short edge, the video model, the checkpoint route, and a seed for one shot.
A change lands with the message and **Undo what it did** takes it back with the
rest. On the pre-stage it reads the film's settings and changes none. It never
starts a render: Shoot is always yours.

It can also read the finished prompt the video model is given for a shot or
the whole film, the same text as **What the model reads**, and the sampler row
with the node's seed. Ask it why a shot came out as it did and it will usually
start there.

### How it prompts each model

Each model family can have prompting notes for Stagehand in
`creator/prompts/stagehand/skills/<family>/`, where `<family>` is the family
id (`h3`, `ltx25`, `krea2` and so on):

- `light.md` is a short card in four sections: Form, Required, Pitfalls, and
  Load heavy when. The card of the family on your screen goes into every
  message: the pre-stage's model on the pre-stage, and the film's video model
  everywhere else.
- `heavy.md` is the full version. Stagehand reads it, or another family's card,
  with its `load_model_skill` tool when it decides it needs it.

The files are read on every message, so an edit counts from the next one
without restarting ComfyUI. The pack ships them with headings only, and a file
with only headings counts as missing: for that family Stagehand is told nothing
extra.

When the film is ready and you want to see it, Stagehand can offer a render: a
card in the conversation with the model, the shots, the length and the frame,
and **Render** and **Not yet**. Nothing is queued until you press Render, which
queues the film as it is then, the way Shoot does. Stagehand hears which you
pressed with your next message.

It can use your presets too: ask for one by name and it applies it, to the film
or to one shot, all of it or the sections you name. A preset's strip replaces
every shot, so that part is applied only when you ask for it. Ask it to save the
film and it keeps it as a piece preset. Presets never carry the node's seed.

### What it may change

**Can change all** in the message box opens a row of chips: **Film**,
**Frame**, **Model**, **Pictures**, **LoRAs**, **Library** and **Render**. All start on. Turn one off and Stagehand cannot do that for the rest
of the conversation: it says what it would have done and asks you to allow it.
Reading is never refused, and looking through LoRAs and the library counts as
reading. With Render off it does not offer render cards. The chips are saved
with the conversation. The last chip, **Check its work**, is not a permission:
see [Checking its work](#checking-its-work).

### Earlier conversations

Every conversation is saved on this machine after each message, so a reload
loses nothing. The clock button in the window's header lists them, newest
first, with what each made as its picture and where it was held (Shot,
Pre-stage, Timeline, Blockout). Search by title, or narrow the list to
**This piece**. Pick one to go on with it here: what was said comes back and
the model is sent it again. One that was about another piece goes on with
the piece you have open, and says so.

- **Pin** keeps one at the top and out of the clean-up; otherwise the newest
  fifty are kept.
- **Delete** asks once, then removes it and its pictures.
- A conversation is named after the first thing you said. Double-click the
  title in the header to rename it.

They live in the user directory, in `continuity/stagehand/`, one folder per
conversation with its pictures beside it, and are not part of the workflow.

## Going back to a setup

Different checkpoints and LoRAs want different steps and cfg. Every time you
queue, the node remembers the sampler row for the checkpoint, the LoRAs and the
turbo switch it was queued with.

- When you switch back to a combination you have run, and the row says something
  else, a dashed **last here** pill at the end of the row names the settings it
  last ran at. Click it to put them back; it then turns into **undo**. Nothing
  changes until you click, so you can also run two checkpoints at the same
  settings to compare them.
- If the checkpoint has run but not with these LoRAs, the pill reads **other
  LoRAs** and offers the checkpoint's latest run.
- **Setups** at the end of the row lists your recent ones for the model family
  the node is on; switch family and the list switches with it. Clicking one puts
  its checkpoint, LoRAs, turbo and sampler settings on the node. Your prompt,
  references, canvas and seed stay. Star a setup to keep it at the top; the 30
  latest of each family are kept besides the starred ones.

A LoRA's strength does not make a new setup: the last one used is kept with it.
*Settings → Stored data* clears the list.

The **gallery** shows the same thing for finished renders, older ones included,
because each file carries the workflow that made it. Point at a render
to see its checkpoint, LoRAs and settings. Click that line to see only the
renders made with that combination, or search by model, LoRA, settings (`30
steps`) or words from the prompt. Turn a render over and press **Setup only** to
put its setup on the node without touching your prompt. Files saved with metadata
disabled show nothing.

## Sampler row extras

- **Turbo** engages the family's distillation (a LoRA on H3 and Qwen Image
  Edit, a checkpoint swap on Krea 2 and Flux 2 Klein) and presets the sampler
  row. Releasing it restores your row exactly.
- **Faces** runs a second small generation per pass: each face is tracked,
  cropped, re-drawn at 512 px and pasted back under a feathered mask. Needs
  the SAM 3 checkpoint.
- **VDN-H3** samples the shot through Video Delta Net: nearby frames keep
  exact attention and the rest of the shot goes through a linear-attention
  branch, so the cost grows with the length of a shot instead of squaring.
  Pick a stage from `models/vdn` (see [models](models.md)); the port that runs
  it ships with the pack. It is for long shots — under about fifteen latent
  frames it falls back to plain attention and only costs — and it is slower per
  step than the int8 attention routes, so a strip of two-second cards gains
  nothing from it and a strip of fifteen-second ones does. Throwing the pill
  throws turbo with it: the stage's own 8-step adapter is the distillation, so
  the row is set to 8 steps, er_sde + beta on the checkpoints' own shifts
  (the port's example row), the turbo file is left off the run and the quality
  stops are not drawn. Turbo off under VDN is the 50-step stage. Switching VDN
  off gives the row back to the turbo file, or releases the switch if the pill
  was what threw it. The turbo lead-in holds the adapter off for its opening
  steps the way it holds the file off. Does not
  combine with sage attention (both replace the same forward) or with SLA
  (its windows run exact attention, so there would be nothing to sparsify);
  kitchen attention, the caches, Spectrum and low vram compose.
- **Attention** is one pill with four positions, because a model has one
  attention: the checkpoint's own, *sage* (KJNodes, quantized), *kitchen*
  (core's int8 kernel, nothing to install) and *sla* — block-sparse attention
  from [ComfyUI-PlagueKind-Nodes](https://github.com/PlagueKind/ComfyUI-PlagueKind-Nodes),
  which attends a fraction of the key blocks rather than a cheaper kernel over
  all of them. SLA is at the pack's own tuning, pays off in proportion to how
  long and large the shot is (short ones fall back to dense on their own), and
  is the inference path the lightx2v SLA turbo LoRA was distilled against, so
  it is at its best with that LoRA on the stack. It needs Triton; the pack
  registers the node only where it can run.
- Accelerator pills (caches, sage attention, low vram, and so on) appear when
  the matching optional pack is installed. All caches trade fidelity for
  speed, so A/B against a native render before trusting one on a final piece.

## Sampling on two GPUs

H3 can sample one shot across several cards, which on a pair is roughly half
the wall clock. Install the [Raylight community
fork](https://github.com/Karmabu/raylight), since the upstream Raylight has no
H3 path, and a **Sampling** row appears at the top of the weights popover. Pick
`Raylight · 2 GPUs` and queue as usual: the checkpoint is loaded into one Ray
worker per card and the sequence is split across them, while the prompt is
still encoded and the video still decoded on your own card. Preview frames keep
working if you have KJNodes and `taeh3.safetensors`.

It carries the first sampling pass and nothing else. These are **refused before
the queue starts**, with a message saying what to switch off, rather than
quietly dropped from the render:

- the refine (two-pass upscale), faces and re-detail passes,
- the turbo lead-in,
- sound seams on a ComfyUI build without native audio-guide support,
- ControlNet guides: they reach H3 through the conditioning, so they would
  arrive intact and then be ignored by Raylight's own forward pass,
- every accelerator except sage attention, which Raylight runs itself,
- device pins from ComfyUI-MultiGPU: the Ray workers want the cards,
- a strip that routes to both checkpoints. Force the route to Ref2VA; it takes
  everything FL2VA does.

Blended sound seams use native audio keyframes on compatible ComfyUI builds,
including a shot continuing the previous soundtrack or joining a supplied
clip's sound. Continuity checks that fractional audio anchors and mixed
keyframe/reference payloads work before queueing; older or incompatible cores
refuse the seam with an update or single-GPU option. Ordinary audio references
and unblended sound seams keep their existing reference behavior. This path is
verified at the CPU conditioning and layout level; multi-GPU generation and
audio quality have not been verified.

One thing changes without being refused: LoRAs are merged inside the workers by
ComfyUI's own loader instead of this pack's H3 stack, which is worse on
quantized checkpoints. Picture seams, the sigma shift, GGUF checkpoints and
everything the compiler does are unaffected.

The pre-stage's stills always sample on one card. Starting a Ray cluster to make
one frame costs far more than it saves.
