# Tools

In the fullscreen editor, press the **Continuity** wordmark at the top to open
the tools dashboard. The benches live there; the smaller tools live on the
node's rail.

![The tools dashboard](img/dashboard.png)

**Go to** is where a piece is made: the pre-stage and the shot, each opening
over the piece you already have, and the chat, where you ask for either in
words. **Tools** opens a bench on it.

## ControlNet bench

Turns footage or a photograph you already have into a guide file a render can
follow. Drop in a clip or a picture, cut the span you want, choose a tracing,
and it writes the guide into `input/continuity/control/`. No node is added and
no workflow is touched.

The tracings:

| Tracing | What it draws | Needs |
|---|---|---|
| Edges | hard outlines (Canny) | nothing |
| Lines | a drawing that follows the form | nothing |
| Blocks | the frame flattened into fields of one colour | nothing |
| Luma | the tones with the colour taken out | nothing |
| Blur | the masses and nothing else | nothing |
| As shot | no tracing; just cuts the span or strips the soundtrack | nothing |
| Depth | a depth map (Depth Anything 3) | a model, see [models.md](models.md#the-controlnet-bench) |
| Pose | a skeleton (SDPose) | a model, see [models.md](models.md#the-controlnet-bench) |
| Matte | a white-on-black mask of a named subject (SAM 3), for video inpainting: everything outside the white stays the source clip, only the subject is regenerated. Invert it to keep the subject and replace the world. | the SAM 3 checkpoint |

The five arithmetic tracings redraw live while you drag a slider, and pressing
play traces the clip as it runs. Depth, Pose and Matte run a model per frame,
so you press **Trace** and the written file is what plays back. The preview is
one rectangle with a draggable seam: footage on the left, tracing on the
right.

**Send to pre-stage** aims the still at the guide where its model can follow
one (Qwen Image Edit 2509/2511 read it as a picture, Qwen Image 2.1 through
its Fun ControlNet, H3 through its own) and makes it the init image
everywhere else; **Send to the shot** attaches it as a reference you can cite
with `@`. Neither is required;
the file is in the picker either way.

## Blockout bench

Stages the piece in 3D. It is the timeline's window with a stage in it: the
script as a column on the left, the stage in the middle, one inspector on the
right, and the piece at its real length underneath. It works the way the reel
works (a script of shots, joins, kept takes, reshoots, one **Shoot**) and the
two are windows on the same piece: a shot staged and shot here is a kept take
in the timeline, and a shot written there is in this script, with no staging
until it is given one. **Open the timeline** goes across and **Open the
blockout** comes back. Nothing selected means the piece is selected. A set is
taken off the piece from its own page in the inspector; its shots stay, with no
staging.

![The blockout bench: the script on the left; the kitchen set as a floor plan with @ben selected at the end of his walk, the shot camera's frame in the corner and the sheet of stops under it; his blocking in the inspector over what the model is given; and the piece underneath with a kept take on shot 1 and shot 2's guide on its card](img/blockout.png)

There is [a film](vid/timeline-blockout-stagehand.mp4) of a shot being staged
here and played, from the timeline and back.

No model, no download, no queue for the stage itself: the renderer is
arithmetic in the browser, and what the glass shows in **Guide** is exactly what
is written.

### Sets and staging

A hard cut starts a scene, and a scene has a **set**: walls, blocks, posts and
people. A hard cut may also keep the set it had (same room, new angle); the
join says which. Each shot has its own **staging** on its set: the shot
camera's marks, and marks for each person. The camera
and the people go through their marks at a steady pace, already moving on the
first frame, and a person turns the way they walk as they set off.

The set is shared, the blocking is not. Moving a wall or the table changes the
set, so every shot of its scene is shot again; moving a person changes only the
shot you are on. The sets show over the film as brackets, and as frames beside
the cast above the script.

A shot with no staging offers the sets there are, or one of five ways to start
a new one: Two-shot, Corridor, Interview, Street corner, or Bare floor. Each
brings its own people, its own camera and its own move. A shot carrying a guide
the old bench wrote, with its `.json` saved beside it, takes that scene as its
set and staging the first time the bench opens on it.

Enter at the end of a staged shot writes the next one on the same set, with the
camera where it stopped and everyone on their last marks, as a continuing join.

### The glass

Four views: **Stage** (clay, the grid, the shot camera with its path, where
people walk, names), **Guide** (the pass exactly as the file will hold it),
**Still** (one frame from the image model, to check the look: drawn, not built
yet) and **Take** (what came back, at the playhead). Play runs the shot's time;
dragging across a shot on the strip scrubs it.

The set is handled from one of three places. **Plan** is the set from above, as
a floor plan, and is where the bench opens: drag the floor to slide it, the
wheel zooms. **Look around** flies around the set: drag orbits, shift-drag
slides, the wheel zooms. Neither changes anything, and in both the stage is the
whole of the glass while the shot camera's frame stays in a **monitor** in the
corner, as the stage or as the guide; pressing it stands you in the camera.
**What the camera sees** is that: every gesture writes a camera stop at the
playhead, drag turns it, shift-drag moves it sideways and up, the wheel moves it
forward. **Put the camera here**, in Look around, moves the shot camera to where
you stand.

A **badge** on the glass says what a drag is about to do before it does it:
move the stop the playhead is on, or write a new one where it is not; and that
a table or a wall is the set, so moving it changes every shot staged on it.

**Thirds and depths** draws the lines the staging sentence is read from: the
two that part frame left, centre and frame right, and the two depths where the
foreground and the midground end.

Click a piece to select it; its handles hang off it. **Move** (`1`) slides it
along the world axes or, dragged by its body, across the floor; **Turn** (`2`)
gives it three rings that snap to 15°; **Lift** (`3`) takes it off the floor.
Dragging a person writes a stop at the playhead, so move the playhead first to
give them a second one, or use **Draw path** (`5` or `P`): each click on the
floor is the next stop of whoever is selected, or of the camera when nobody is,
and the stops are spread at one pace over the shot. Escape puts the tool down. A piece rests by itself: whichever way up it is, its
lowest point sits at its height off the floor, so a figure laid flat lies on
it. **+ Person**, **+ Block**, **+ Wall** and **+ Post** add to the set, and
Delete takes the selection off it.

In Look around, the path of whoever is selected, or the camera's, can be worked by
hand. Pull the line to bend it, drag a ringed stop somewhere else, or drag the
knobs either side of a stop to say how the curve passes it. They move on their
own level; with **Lift** they go up and down. People face along the curve. At a
stop, **Sharp corner** and **Smooth again** are beside the speed.

A shot with no staging offers the sets there are, five quick starts of plain
blocks, and the **Scene library**: sixteen whole sets made of models (rooms at
home, places of work and public places, streets, and outdoors), each drawn from
where its camera starts, with people in it and a camera move. Pressing one makes a
new set from it; everything on it can then be moved, changed or taken away.

**Focus** (or F) gives the stage the whole window: the script and the strip fold
away, the tools float over the picture, and the sheet of stops stays under it, with
the way to the shot before and the next.
The inspector becomes a drawer that slides in when a piece or a set is picked; **I**
or **Inspector** shows it or puts it away. Shift+F hides the browser's own bars as
well. Escape leaves focus first, and the window opens as it was last left.

**Size** (4) is the fourth tool beside Move, Turn and Lift. A square on each side of
the selected piece stretches it that way while the opposite side stays put; the top
one makes it taller from the floor. A person, and anything that moves in the shot,
stretches from its centre instead, so where it stands in each shot does not move.
The round corner grows or shrinks the whole piece where it stands, and Shift does
either from the centre. Its size is written beside it as you go. In the inspector
every piece has **Size**, people included, with **Proportions** (kept for people and
models, free for plain blocks), and anything with a usual size has **Scale** in
percent and a way back to **Usual size**; a person also has heights from **Doll** to
**Colossus**. Size belongs to the set and holds in every shot on it. A person or a
model well off its usual size is said to be in the staging sentence.

**+ Model** opens a shelf of simple things (furniture, parts of buildings, street,
nature), all drawn in code. Each fills its piece's own box. **Detail** shows it as
a block, a rough shape or in detail, piece by piece or, on the set's page, for
everything on it; size and place never change. **Looks like** gives a block a
model or takes it away.

**Moves in this shot** lets a thing, a car say, have stops like a person. It is
then moved in that shot alone; the other shots keep it where it is.

**Keep looking at** turns the shot camera to somebody or something for the whole
shot, whatever path it takes.

**Camera shake** is for the whole shot: Barely, Held in hand, Walking or Running,
with how much and how fast. It is laid over the path and seen in What the camera
sees, in Guide and in the file; the path stays smooth. The same shot always
shakes the same way until **Another shake**, and a shot continuing from another
goes on with its shake.

Under the glass is the **sheet of stops**: a lane for the camera, for everyone on
the set and for whatever moves in the shot, a diamond for each stop, and one
playhead through them all. Drag a diamond to change when; double-click a lane to
add a stop there; press anywhere else on it to move the playhead, which snaps to
a stop. **Add stop** (`K`) makes one at the playhead for whoever is selected, or
the camera, and `,` and `.` step from stop to stop. The arrows at its right go
to the shot before and the next.

**Speed** opens the speed of whoever is selected, or of the camera, under the
sheet. Each stop keeps its time; the curve says how fast the stretch between two is taken,
and dragging a point up there slows it elsewhere, so it still arrives when it
did. The buttons take the stretch the playhead is in: **Natural**, **Steady**,
**Start gently**, **Stop gently**, **Rush in**, **Rush off**. **Wait until here**
stays at the last stop until the playhead. Clicking a
stop puts the playhead on it and offers **Remove this stop**; clicking anywhere
else moves the playhead.

### What a shot sends

Under the inspector, whatever is selected, is **What the model is given** for
the shot on the glass: the first and the last frame of its clip as the file
will hold them, the file, and the words. Pointing at a clause of the words
lights the piece it is about, pressing it selects that piece, and a clause the
last edit changed is lit for a moment. The words are read off the first and the
last frame alone; stops in between, bends and speed reach the model only as the
clip.

| | |
|---|---|
| The guide | a clip along the shot camera's path, at the family's native canvas and frame grid, in the shot's pass. Written under `input/continuity/blockout/` by Shoot, named after the shot's staging so an unchanged shot reuses it, and attached as the shot's guide. Families without a ControlNet get the words alone |
| The words | who stands where, in their posture, and how the camera moves, in the model's own words, added after the shot's prose (refined or not). **Words** chooses: **Yours, then the staging** is that, and **Yours only** sends the shot's prose and nothing the bench wrote about the scene, for the piece or for one shot. Where the clip is a reference video, the one line that names it stays, because a clip is only followed where the words name it |
| How firmly | **Firmly** (1.0) or **Loosely** (0.6); a shot whose people change posture or leave the floor suggests loose |

Five passes, four of them the ControlNet bench's own names:

| Pass | What it writes |
|---|---|
| As staged | no tracing, just the clay render itself, as footage |
| Labelled | the stage as you see it: the clay, the cast in their colours, and the name of every named piece drawn into the frame. For a family that is shown the blockout as a reference video; the line that names the clip then says its colours and name tags are labels and not part of the picture |
| Depth | near bright, far dark, taken from the geometry, so nothing is guessed |
| Blocks | each piece one flat field of colour |
| Lines | the set's edges, white on black |

**Depth as alpha**, on As staged and Labelled, lays the clip over black with its
depth as the alpha: what is near is as drawn, what is far fades out, so footage
of the set also says how far things are. A video file and the model's own
encoder hold three channels, so an alpha cannot reach the model as a fourth;
this is the alpha once it is on a ground. For the piece, or for one shot. How a
model reads it has not been measured.

The piece sets the pass every staged shot sends; a shot can send its own, or
**None**. The derived guides nothing points at any more are swept when the
bench closes.

A person can **Play** a cast member and a thing can be **Called** a word
("table", "doorway"). Named pieces are written into the staging: *"@anna is
lying on the floor at centre in the midground; a table at frame left in the
foreground; @anna ends standing. The camera pushes in toward @anna at slow
speed."* A depth map says nothing of who is who, so there the words are the
mechanism. **Labelled** with **Yours only** is the other way round: the clip
itself says who and what each block is, and the words are only the ones you
wrote. Whether a model paints the name tags into its picture, or the cast's
colours onto their clothes, has not been measured yet. **Copy** hands you what
the bench adds for any other prompt.

### Takes and joins

What releases a take is the reel's rule with staging added: a change to a
shot's camera marks, a person's marks in it, its pass, whose words it sends or how firmly it holds
releases that shot and the shots that continue from it; a change to a set
releases every shot staged on it; looking around, selecting, scrubbing and
switching views release nothing.

At a continuing join the frames handed over come from the previous shot's end,
so the next shot's first marks should be where the last ones stopped. A join
that does not line up says what jumps (the camera's distance or turn, who
moved and how far, a change of posture), wears the accent on the strip, and
offers **Start shot N where shot N−1 ends**.

### Stagehand

**Stagehand** in the bench's header opens its floating window (see
[Stagehand on the node](the-node.md#stagehand) for moving, docking and
minimising it).
Say what the set should be, who is in it and what the shots are, and it builds
that in the bench while you watch: objects and ready models on the set, the
cast, the scene's text, shots, a camera for each, and who walks where. It
looks at what it built before it says it is done, and the pictures it looked
at are in the conversation. It never shoots the film: Shoot stays yours. It
makes a picture on the pre-stage when you ask for one, the same way as
[in the timeline](timeline.md#stagehand).

The message box is the node's prompt box. `@` lists who is in the piece's cast
and, under them, the cast library; somebody picked from the library is cast
onto the piece with their files, so Stagehand stages that member and does not
invent one.

![Stagehand at work in the blockout bench: the conversation over the inspector with one line for each thing it did and the pictures it looked at, the set it built on the stage with the shot camera's frame in the corner, and a pill on the glass saying what it is doing](img/stagehand.png)

| | |
|---|---|
| The model | whatever the refiner's settings have selected, on a server or in ComfyUI. The header names it and where it runs, and **Change** opens the refiner's settings. A change applies from the next message. It is designed for larger models, 27B and up; nothing stops a smaller one being tried |
| A message | Enter sends, Shift+Enter breaks the line. Up to four [pictures or clips](the-node.md#pictures-and-clips) can go with it, from **+**, dropped on the window or pasted: a reference for the set, or a frame to match. They are part of what you said, not references of the piece until put there |
| What it knows | the scene as it stands, the shot and the moment the bench has open, and what is selected, so "move this to the window" means what you are looking at. It starts on the set the glass shows |
| Refined prompts | where the refiner rewrote a shot, the film or the pre-stage, it reads both your text and the refined version, and is told which of the two renders. Asked to change a refined shot, it can edit the refined version itself, the reference parts some models' rewrites have included, so the change reaches the render without refining again. It never starts or removes a refined version, and on the pre-stage it only reads it |
| What it sees | every file attached to the film and its shots, named by what it does there: a start or end frame, a reference picture or clip, a guide, a shot that is a finished clip. A small picture of each goes with the first message after it is attached, six a message at most, and a clip goes as three frames across what of it plays. `look_at` shows any of them larger, a clip as video, or a cast member's pictures. A sound has nothing to see and is only named |
| While it works | each thing it does lands at once: the object lit on the stage, the words in the script, the shot on the strip, and a pill on the glass says what it is doing. You can orbit, play, scrub and select. Editing and Shoot wait, and are yours again the moment it is done, fails or is stopped |
| **Stop** | ends it at once. What was done stays |
| A failure | a server that did not answer, a reply that could not be read or a model still loading is asked again by itself, twice more, and the line that says it is working says so. One that stays failed is said in the server's words with **Try again**, which goes on from what it had done: nothing is typed again and nothing is done twice. A wrong key or a missing model is not asked again unasked. After 60 exchanges on one message it stops, with **Go on** |
| LoRAs | it sees every LoRA on the film, on a shot and worn by the cast, with its strength and trigger words, and on the pre-stage the ones there. It can search the whole LoRA library on this machine by name, title, trigger words and tags, narrowed to a base model or a folder, and read what one LoRA's sidecars say about it. It attaches a LoRA to the film, a shot, a cast member or the [pre-stage](the-node.md#the-pre-stage), changes its strength, its trigger words or whether it is on, and takes it off. A LoRA attached anew starts where the [LoRA manager](#lora-manager) last had it, or at the strength its author suggests. The LoRA the pre-stage's turbo switch holds is left alone while turbo is on |
| The library | it looks in the [library](#the-library) before it writes an outfit, a pose, light, a place or a style of its own, and puts what fits into the film's text or a shot's, or takes it out. What it had to write itself it saves there with a preview, unless you set it to ask first or never. A new category is always asked about. Each entry it used or wrote shows as a card in the conversation, which opens it in the library, and one it wrote can be deleted from there. Only the words are sent to the model, never the pictures |
| The node's settings | it reads the film's video model, frame shape and size, checkpoint route and the seeds shots carry. On the Shot tab, the timeline and the blockout it can change the frame's shape and short edge (a shape it picks rules over a picture's, as one picked on the pill does), switch the video model, set the checkpoint route and give a shot a seed of its own or take it away. It does that when asked, or when the shot described needs it, such as a tall frame for a phone. On the pre-stage it only reads them. It never starts a render |
| What the model reads | it reads the finished prompt for a shot, or every pass of the film, as **What the model reads** shows it, and the sampler row with the node's seed. Both only read, everywhere it works |
| A render | it can offer one as a card in the conversation, with **Render** and **Not yet**. Only your press queues it, the way Shoot does; it is told which you pressed. Not on the pre-stage |
| Presets | it finds your piece and shot presets and the built-in ones, applies one to the film or a shot when you ask (the strip only when named), and keeps the film as a preset when you ask. The node's seed stays as it is |
| What it may change | chips under **Can change all** turn groups of its tools off for one conversation: Film, Frame, Model, Pictures, LoRAs, Render, Memory. All start on. A refused call is explained, not made; reading is always allowed |
| Pictures | only when asked. A picture is made on the pre-stage and goes nowhere in the film; asked for a start frame, end frame or reference, it puts it there as a second step. They are made on the [pre-stage](the-node.md#the-pre-stage) with its own model, LoRAs and settings, one render each on ComfyUI's queue, and named p1, p2 and on so a later message can place one or build on it. It writes the picture's words, the cast it names and the pictures it builds on into the pre-stage, as you would, and renders it there: the pre-stage changes in front of you, its prompt lights up, and the picture lands on its stage. The pre-stage waits while Stagehand works, and **Undo what it did** puts it back as it was. A picture put on the film keeps the words it was made from and the pictures made beside it |
| Undo | everything one message made it do is one step back, and one step forward again |
| Memory | it saves what you correct and what you say you always want, so you do not have to say it again. Each entry is one line, either general or for one model family (a lesson about Krea 2's prompting is only in front of it when Krea 2 is on screen). Every save shows in the conversation as a line with **Edit** and **Undo**; Undo takes it out and Stagehand is told not to save it again. What is remembered goes into its instructions from the next conversation on. The star in the window's header opens the Memory panel: everything remembered, by scope, with edit, delete, a link to the conversation that saved it, a way to add an entry yourself, and a switch to turn memory off (off, it is told nothing remembered and cannot save; the entries stay). The file is `continuity/stagehand/memory.json` in the user directory |
| What it writes | you see the reply as the model writes it: its thinking, its words and the calls it is writing with their arguments, in the conversation, a few times a second. Its thinking stays in the transcript afterwards, folded under **Thought**. A reply stopped or failed halfway keeps what it had written |
| The transcript | what it says is drawn from its markdown: lists, tables, code and links. Under it is one line for each thing it did, which opens to the tool's own answer. A call that was refused is drawn as that, with the reason. **New conversation** starts a new one and leaves the piece alone; the one before stays in the history |

The timeline has the same button, on the same conversation, with a film's tools
in place of the bench's: see [Stagehand in the timeline](timeline.md#stagehand).
Asked there for a 3D scene, it opens the bench on that shot and goes on here.

A server is asked with tool calls. A model in ComfyUI has none, so it is asked
in words and answers with a list of calls in JSON; each exchange is a job on
ComfyUI's queue, behind a render that is running. A server that does not call
tools is asked the same way, and the window says so. Closing the window or the
bench does not stop it: the button carries a dot while it works, and the
conversation is there when the bench is opened again, for as long as the page
is. It is not saved with the workflow, but it is saved on this machine after
every message, and the window's **Earlier conversations** list opens it again
(see [Stagehand on the node](the-node.md#stagehand)). Every conversation is
logged under the user directory, in `continuity/stagehand/`, with its
pictures; the newest fifty are kept, and any you pinned.

Nothing here has been measured on a model yet: how well any model stages, how
the plain-JSON form compares with tool calls, and what a model in ComfyUI costs
per exchange are all still to be read on the bench (`tools/stagehand_bench.py`).

### Without a piece

Opened where there is no strip (from the pre-stage), the bench is a piece of
one shot: no strip, no joins, and **Write the guide** in place of Shoot. One
camera mark writes a still, more write a clip with the scene beside it, and
the result goes through the same doors a tracing does (**Aim the shot at it**,
**Aim the still at it**). On a piece, the pre-stage's door is under the shot as
**Send**.

## Upscale bench

Takes any still or clip (from this pack or not) and makes it bigger or
repairs it. Results land in `output/continuity/upscaled/`, beside your
renders, and can be attached to the shot or pre-stage from there.

Two backends:

- **Sharpen** is a GAN upscaler (anything spandrel loads) through core's own
  tiling. It resolves detail that is already in the picture and invents none:
  a face comes back the same face, and soft footage comes back soft and
  bigger, which is the honest answer for it.
- **Restore** is SeedVR2. It repairs rather than enlarges: compression
  artefacts, grain, the softness of a small frame. On a clip it reads several
  frames at once so movement doesn't boil. **Frames at a time** is the dial to
  lower if a long shot runs out of VRAM. Much slower than Sharpen, and the
  right answer for footage with something wrong with it.

The preview shows one square of the source at the size it will actually come
out, split against plain resampling, which is the comparison worth making.
**Try it here** runs the backend on that square alone, so you can dial
settings in seconds instead of re-running the whole file. On a clip, the trim
bar cuts the span first, and **This frame** takes just the frame under the
playhead as a picture.

A third entry, **Refine (DLSS 5)**, is the neural refiner below at the size
the picture already is — on the bench so the tile can be judged against the
plain source, and offered as a **Then refine** switch on Sharpen and Restore
so the material is drawn onto the enlarged picture.

Files for both backends: [models.md](models.md#the-upscale-bench).

## Swap

Puts one of your cast in somebody else's place. A clip goes in, you click who to
replace and pick who takes their place, and the same clip comes back with the
same moves, camera and sound. It is on the dashboard, and **Swap** on a finished
render opens it with that render. It runs on MiniMax H3 with a LoRA that is
published separately: see [models.md](models.md#the-swap-bench).

1. Drop in a clip, or choose one: one continuous shot, 15 seconds at most. Of a
   longer clip only the stretch marked on the bar is swapped. It starts out as the
   first 15 seconds; drag it to where you want it. The new file is that long, and
   the rest of the clip is not in it.
2. Click the person. An outline appears, and with several people in the frame the
   field says which one it is, "the person on the left". Those words are what the
   render is told. If people change places in the clip, write what they wear
   instead: "the man in the grey coat". A second click adds to the outline,
   Alt-click takes away. With one person in the clip you can skip this. Without
   SAM 3 you type the words.
3. Pick somebody from the cast, or a picture. A member goes in with their picture
   and the LoRA they wear on H3, or with either alone. Where their LoRA is for an
   image model, **Make a picture of them** draws them once with it and swaps them
   in from that. What is written on their card becomes the chips under **What the
   model is told**. You can leave those empty; describing somebody from head to
   foot can bring the likeness closer, and a vision model in the refiner's
   settings can write it from the picture. Removing a chip changes this swap and
   not the member.
4. **Test** makes the first five seconds of that at half the size and shows them
   beside the footage. Drag the seam to compare. While anything renders, the bench
   shows its preview, and under it which step it is on, how long it has taken and
   about how long the remaining steps will; **Show the clip** puts the footage back.
5. **Swap the whole clip**, or **Swap these 15 seconds** where the clip is cut,
   makes all of it at full size. It is a render of its
   own, so its details differ from the test's. The file lands in
   `output/continuity/swapped/`, and can go to the timeline, a reference or the
   upscale bench.

You can close the bench while it renders. Open it again and it is as you left it,
with the render's progress or its result. **Swap** on another finished clip opens
a bench for that one, and the first is kept. Reloading the
page keeps them too, and finds the render again; closing the browser tab does not.
The files are in the output folder either way.

**What it runs on** is the shot's own: the bench opens with the model files, the
turbo LoRA and its strength, the sampler row and the size of the node you opened
it from. All of them can be changed on the bench. That is for this swap alone, and
neither the node nor the files new nodes start with change. **The LoRA author's**
puts the sampler settings and the turbo LoRA the swap LoRA was published with in
place of the shot's; try it if a swap on yours comes out weak. **The shot's** goes
back. The shot's other LoRAs are not used. Where the shot is on another model, or
runs on VDN-H3 or on a turbo LoRA that is not for Ref2VA, the bench starts from the
author's settings and says why.

**Cut them out** takes the person off the background of their picture first. It is
on where a BiRefNet is installed. The seed and the LoRA's strength are under
**More**. If a swap comes out wrong, try another seed before anything else.

The whole picture is generated again, so the background and other people can
change a little. A picture that shows the person from head to foot works best:
what it does not show, the model makes up. Swap a real person in or out only
with their consent; the LoRA's page asks for that too.

## Image to 3D

Lifts a picture into a textured mesh you can turn in your hands, stage and
shoot around. It runs core's own Pixal3D / TRELLIS.2 pipeline, the one the
template shows, with the few choices worth making in a drawer and everything
else fixed where the template's authors put it. It opens on the piece's still
when there is one; drop another picture anywhere to replace it. One object on
a plain ground lifts best.

The choices:

- **Model.** **Pixal3D** keeps the mesh where the picture put it: it estimates
  the picture's camera, and the mesh is built along the rays through it.
  **TRELLIS.2** builds a centred object that is not aligned to any camera.
- **Views.** With Pixal3D, add **Left**, **Back** and **Right** pictures of the
  same object beside the **Front**, and the hidden sides are built from them
  instead of guessed. More than one view runs the multi-view model; one picture
  runs the single-view model, or the multi-view one if that is the only Pixal3D
  checkpoint you have.
- **Detail.** Standard builds the shape at 1024; **High** at 1536, slower and
  heavier on memory.
- **Background.** **Remove it** cuts the object out (BiRefNet); **Already cut
  out** reads the picture's own transparency instead.
- **Surface.** **Full PBR** unwraps the mesh and bakes colour, roughness,
  metal, normal and occlusion maps at the **Texture size**. **Colour** paints
  onto the vertices with no unwrap. **Shape only** never loads the texture
  model.
- **Faces.** What the mesh is decimated to after the remesh. Fewer is lighter
  to stage and shoot around.

**Build mesh** queues the build like any other render, so Cancel and the
progress bar work. The track under the stage shows each of the six stages as it
lands (the cut-out, the camera, the sparse structure, the shape, the texture
and the bake) and how long it took. Press a finished stage to see what it made.
Building again with only the surface changed starts at the texture: the
structure and the shape come from ComfyUI's cache. Building again with nothing
changed draws a different take.

On the stage the picture stands in front of its own camera, with the mesh at
the end of its rays. It is shown at the cut-out and the camera stages and
hidden after them; **Picture in scene** brings it back. **Picture's camera**
looks through that camera, so the mesh sits under the picture it was lifted
from; drag to leave it. **Textured**, **Clay**, **Wire** and **Normals** change
how the surface is drawn. After a Full PBR build the drawer lists the baked
maps, each opening at full size.

The finished GLB lands in `output/continuity/meshes/`, beside your renders,
with what it was made from kept next to it (the cut-out, the camera, the
settings). **Open mesh** in the bar lists that shelf in the picker, the same
gallery as everywhere with **Meshes** beside Renders, and puts a mesh back on the stage
with its picture at its camera and its settings in the drawer, ready to be
built again. A GLB with nothing kept beside it still opens, without a picture.

The drawer's **Shoot** page sets the stage for photos and turntables:

- **Lighting.** **Studio** and **Outdoor** are HDRIs from
  [Poly Haven](https://polyhaven.com) (CC0, 4k); **Neutral** is a plain grey
  room. **Turn the light** rotates it around the mesh, **Brightness** scales
  it, and **Sun** is how much of the HDRI's brightest part is cast as a real
  shadow-casting light (less of it is less light, not softer light).
- **Background.** **Plain**, or **Surroundings**: the HDRI itself behind the
  mesh, with a **Softness** blur.
- **Ground shadow.** A contact shadow and the sun's shadow on an invisible
  floor.
- **Frame.** 16:9, 1:1 or 9:16, drawn over the stage while the Shoot page is
  open. Photos and turntables are taken through it.
- **Photo.** **As staged** draws the photo the way the stage does, instantly.
  **Path traced** traces the light (real shadows, reflections, the mesh shading
  itself) at 256 samples; it takes a while, longer with the ground shadow on,
  and pressing the button again stops it. Neutral cannot be path traced.
- **Photo passes.** **Depth** (near is bright), **Normals** (red right, green
  up, blue toward the camera) and **Mask**, drawn from the mesh alone on black
  and written beside the photo.

**Take photo** writes the photo and its passes to
`input/continuity/lift/shots/`; **Turntable clip** renders one orbit from the
view on screen into the input folder. Both are there to cite with `@` in a
shot.

Files: [models.md](models.md#image-to-3d).

## Splats

Makes a gaussian splat: a cloud of soft, coloured blobs that looks like a
photograph from any angle, which you can orbit, put in a 3D scene or open in
SuperSplat, Blender or a game engine. It opens on the piece's still or take
when there is one; a clip opens on Scene and a picture on Object. Drop a
picture or a clip anywhere to add it.

There are two kinds, and they are made in different ways:

- **Object.** One picture of one thing, built by core's TripoSplat pipeline
  with the template's settings. It is generative: the sides the picture does
  not show are the model's guess. The choices are the **Model** (**TripoSplat**,
  or **Idol**, Comfy-Org's fine-tune with a sharper read on stylised
  characters and props), the **Background** (**Remove it** with BiRefNet, or
  **Already cut out** to read the picture's own transparency), the **Density**
  (262k is the model's own; more is denser, not more detailed) and the
  **Seed**. Object needs nothing beyond ComfyUI.
- **Scene.** A clip that moves through a place, or 4 to 500 photographs of it.
  Nothing is invented. The sharpest frames are picked, the bench works out
  where each one was taken from, and gsplat trains a splat until it matches
  every view. What the camera never saw is not there. Scenes work best when
  the camera moves around the place rather than turning on the spot, with
  nothing in the shot moving.

**Cameras** is who works out where each view was taken from:

- **COLMAP** is photogrammetry, the way scanning apps do it: it finds the same
  details across the pictures and solves for every camera exactly. It takes
  hundreds of views, of mixed shapes and lenses, and corrects lens distortion.
  It needs real footage that overlaps by more than half and holds still.
- **Depth Anything** poses a few dozen views at once from what they look like.
  It copes with generated clips, whose frames never quite agree, and with a
  few pictures COLMAP cannot match. Photographs must all be one shape.
- **Auto** uses Depth Anything for anything rendered here (files in
  `output/`) and COLMAP for what you bring in. If COLMAP places fewer than half
  the views, or is not installed, it uses Depth Anything, and the line under
  the finished splat says so when COLMAP was tried. A generated clip you
  downloaded from elsewhere counts as brought in: choose Depth Anything for it.

**Quality** is the most views it uses, at what size, for how many steps, and
the most gaussians it may grow to:

| | COLMAP | Depth Anything |
|---|---|---|
| **Draft** | 80 views, 720 px, 5,000 steps, 500k | 16 views, 720 px, 3,000 steps, 300k |
| **Standard** | 200 views, 1080 px, 15,000 steps, 1.5M | 32 views, 1080 px, 7,000 steps, 1M |
| **High** | 500 views, 1600 px, 30,000 steps, 3M | 48 views, 1440 px, 15,000 steps, 2M |

A clip gives COLMAP about six frames for each second, at least 48. In the
picker, **Select all** takes every picture in the open folder and Shift-click
takes a run. COLMAP runs on the
processor and takes minutes: 128 photographs took under five on four cores.

**Photographing a place for COLMAP.** Walk around it in overlapping steps, 50
to 200 pictures, at two or three heights. Move your feet between pictures
instead of turning on the spot. Keep the exposure and zoom fixed if your camera
lets you, and avoid blur, mirrors and bare walls.

COLMAP is optional. **Install COLMAP** in the drawer runs pip with ComfyUI's
own Python (`pycolmap`, a small download with nothing to compile).

**Make the clip with H3 or LTX 2.5.** The quickest way is the **Splat
capture — 10 s orbit** [preset](#presets): apply it, name your subject in the
first line, render. To have the refiner write it from your own words, pin the **splat** template in the prompt
refiner's settings (next to the mode templates), write what you want captured
— "the lion statue, walk around it" — and refine. The rewrite keeps everything
in the scene frozen, has the camera circle it slowly at one distance and
height in one continuous shot, and asks for even light, deep focus and no
music. Attach a start frame and the video opens on it and circles from there,
so a still from the pre-stage becomes a scene: render the card, then drop the
take on Scene. The longer the clip, the further around the camera gets. Unpin the template when you are done: it
is per family and stays pinned until changed.

Scene needs [gsplat](https://docs.gsplat.studio/main/), which ComfyUI does
not ship, and an NVIDIA GPU. Without it the drawer shows **Install gsplat**,
which runs pip with ComfyUI's own Python and then builds gsplat's CUDA kernels
once. This takes a few minutes and needs the CUDA toolkit (`nvcc`). If it is
installed but the kernels were never built, the button is **Build gsplat's
kernels**. **Or install it yourself** shows the exact command for your
install, to run with ComfyUI's own Python before restarting ComfyUI:

```
python -m pip install "gsplat>=1.5,<2" "torch==<your PyTorch version>"
```

Both name your installed PyTorch, so pip cannot swap it out while installing
gsplat. With no toolkit, use a
[prebuilt wheel](https://docs.gsplat.studio/whl) for your PyTorch and CUDA;
the drawer names both versions.

**Build splat** queues the build like any other render, so Cancel and the
progress bar work.

**Watching it build.** The stage shows the splat itself as it is made, turning
slowly; drag, pan and zoom work the whole time. For a scene, the views are laid
out while their cameras are worked out, then each flies to where it was taken
and stays there as an outline. The splat grows between them from scattered
points to the finished scene, with new gaussians lit in amber. The camera it is
learning from lights up, and its photograph is in the corner against the splat
from the same spot: move the pointer across it to compare. The line over the
progress bar is how closely the splat matches (in dB). For an object, the
splat takes shape out of noise as it is sampled. What you see is a coarser copy
(up to 131k gaussians), so the finished splat is sharper than its last moment
of training. With *reduce motion* on in your system settings, nothing turns or
flies.

The finished splat then takes the stage: drag to turn it, right-drag or Shift-drag to pan, scroll to zoom, double-click to go
back to the starting view (a scene starts from its first camera). **Take a
still** writes the view to `input/continuity/splat/shots/`, ready to cite with
`@` in a shot.

Each splat is written to `output/continuity/splats/` twice: a `.ply` with
every view-dependent colour, for SuperSplat, Blender or a game engine, and a
smaller `.spz` with base colour only, for the web and ComfyUI's own 3D
preview. **On the shelf** lists earlier splats; press one to put it back on
the stage.

Files: [models.md](models.md#splats).

## Dataset bench

Makes the set of captioned files a LoRA or a full fine-tune is trained on, for
MiniMax H3, Krea 2 and MOSS-Image, and writes it as the folder Fizgig or
ai-toolkit reads. It does not train.

1. **Make a set and add files**: pictures, clips and, for H3, recordings, from
   the picker or dropped on the page. A set that is already captioned comes in
   with **Import a folder**, or by dropping the folder: `a.txt` or `a.caption`
   beside `a.png` becomes its caption, for every model of the set that trains on
   the file. Captions dropped on their own go on the files of their name that
   have none yet. Imported captions count as yours and are not rewritten. To
   have the files without them, press **Leave the captions out** when they are
   in; to take captions off later, select the files and press **Remove the
   captions**. Undo brings them back.
2. **Say who is in them.** After the first files, **Let Stagehand ask about the
   set** has Stagehand look at a few, ask what the set should teach and who is
   who, and sort the files. Or do it yourself: select files, tick a name or press **Somebody new**.
   Each person gets a made-up trigger word, drawn at random, so two sets do not
   end up with the same one. Captions hold the person and not the
   word, so you can change it at any time.
3. **Press Caption all.** Each caption is written with the picture in front of
   the model you chose for [Refine](the-node.md#refine), from one short
   instruction. A model that can watch video, such as Bonsai or a newer Qwen, gets
   the clip itself, cut and cropped as it will be exported and without its sound.
   Your server has to take video too; the bench tries that once. In ComfyUI it
   works with Qwen3.5. Any other model gets eight frames of the same stretch. For
   Krea 2 and MOSS-Image it is the one still that stands for the clip. The trigger word and what is heard are put in
   afterwards, not by the model. For H3 a clip is listened to first, where the
   listener is installed, and the model is told what was heard so that it
   understands what it sees. You can stop and go on later. More than 30 files
   begin with a first batch of 20: tick **Good example** on the best and the rest
   are written like them. The model does not think, whatever the Refiner is set
   to, because that would make a large set take far longer.
4. **Go through them.** Type in any caption, or press **Stagehand** and say what
   should be different. **Revise**, on one file or many, hands the model the
   caption that is there and has it corrected against the file. Ask Stagehand to
   check the captions and it compares them with their files, then goes through the
   doubtful ones four at a time. What Stagehand changed is
   marked until you keep it or put it back.
5. **Export.** The panel shows what will be written and what still stands in the
   way. The folder goes to `output/continuity/datasets`, with the steps for the
   trainer in `READ ME.txt`.

**How captions are asked for**, under **The set**, is the instruction itself, for
each model: a training caption, a short, a detailed or an exhaustive one, for a
person or a thing. You can reword it, and go back to the original. The
instructions are [Fizgig](https://github.com/shootthesound/Fizgig)'s.

**The set** also holds what is taught (people, a style, an action or everything), the
trainer, and a rule for each part of a caption, such as "hair colour every
time". A changed rule offers only the captions it touches for rewriting; one you
wrote by hand is never rewritten unless you ask for that file.

**Several people in one LoRA.** Fizgig's LoRA Isolation keeps two to four people
apart, and the bench offers it once a set has two. Give each of them photos of
their own, 16 or more with the face in view, and say what they are in one plain
word such as woman, man or dog. Where somebody shares pictures, select one and
press **Crop the face of** their name: it adds the face alone as another picture
of them. With 16 of those for each person, Fizgig never has to pick a face out
of a picture of two, where it can take the wrong one. In a picture of two of them, the second is
written as one word, `gweltman`, because Fizgig joins only the person whose
folder it is. Prompt the finished LoRA with the words in `READ ME.txt`: joined
with Isolation, plain without. Leave files with nobody named out of it. On H3
it trains photos only and needs Fizgig 9.7.6 or newer.

**Masks** say which part of a picture training looks at. Double-click a picture,
or press **Mask** in its panel. A click adds the thing under the pointer and
Alt-click takes it away; the brush and the eraser do the rest, and **Main
subject** finds who the picture is of. The first thing you add becomes the mask;
the first thing you take away leaves everything else. Pinch, or scroll with Ctrl
or Cmd, to come closer, and drag to move. Keys: C, B and E for click, brush and
eraser, `[` and `]` for the size, the arrows for the next picture. A mask is made
for the whole picture, so a crop you change later keeps it. Pictures only:
neither trainer reads a mask for a clip. In a caption, tell only of what counts.
Clicking needs a SAM 3 checkpoint in `models/checkpoints` and **Main subject** a
BiRefNet model in `models/background_removal`.

**Mask by words**, above the list, masks many pictures at once: name what counts,
such as "person, hair", and what does not, such as "glasses". It goes through the
pictures you selected, or else those of the list, and leaves the masks you have
unless you say otherwise. Use plain English words. It needs the SAM 3 checkpoint.

An imported folder brings its masks: `photo-masklabel.png` beside `photo.jpg`, or
a picture of the same name in a folder `masks`. White counts fully, black hardly.
The export writes them for the trainer you chose. For ai-toolkit, a picture
without one gets a white mask as soon as any has one, because ai-toolkit gives it
no weight otherwise.

**Crop** in the panel of a picture or a clip chooses the part that trains. **Add
as another** in that window adds the part as a file of its own.

**Split** makes a file of each panel of a contact sheet or a collage. The panels
are found by the lines between them; where there are none, give the columns and
rows. **Cut into pieces** does the same for a clip or a recording: at every shot
change, every few seconds, or where you press S. Shot changes are found by
comparing frames, so a fade is not one. The parts start without a caption, and the
whole one is left out unless you tick **Train on the whole one too**.

**Leave out**, or X, keeps files in the set without training on them. They are not
captioned, checked or exported, and **Take in again** brings them back.

**Sort out**, above the list, measures every picture and clip once and finds two
things. It needs no model, and leaves nothing out by itself.

- **Look alike** shows files that are nearly the same picture side by side: a
  burst, a smaller copy, one saved again or framed a little closer. The best is
  set to stay: one you ticked **Good example**, else the larger, else the
  sharpest. Click a file or press its number to change that, and press Enter to
  leave the others out. **Keep them all** (A) remembers that you want them all.
  The arrows skip a group, and Ctrl+Z takes the last answer back. Mirrored copies
  are not found, nor a clip that begins at another moment.
- **Blurred, Small, Dark, Burnt out** and **Compressed** are filters, there when a
  file has the fault. Small is under half the size it trains at: half a megapixel
  for a picture, half of the set's clip size for a clip. **Good example** on a file
  silences them.

The list and the grid can then also be ordered by sharpness, size or brightness.
A file you add or crop later has to be measured too: **Sort out** comes back for it.

**Clips.** H3 trains on the clip itself, up to its first 124 frames. Krea 2 and
MOSS-Image train on pictures, so one sharp still stands for the clip, and
**Pick another still** changes it.

**What is heard**, for H3: the words, who says them, the voice, the sounds and
the music. Type it in, or let ComfyUI listen with
[MOSS-Audio 4B](models.md#the-dataset-bench). Compare the words with the sound
before you train on them, above all where the bench says it is not sure. Clear
speech is written down well; the sounds are often a guess, and noise or hiss in
a clip makes everything worse. Where
`faster-whisper` or `openai-whisper` is installed in ComfyUI's Python and has
already downloaded a model, **Check with Whisper** shows its words beside them,
and **Use these words** takes them over. The bench downloads neither. A
recording can be captioned once something is known to be heard in it. **Train
without its sound** leaves a clip's sound out.

**Board, Grid and List** are three views of the same set. On the board a person
is a frame, and dropping a file in it says who it is. Scroll with two fingers
to move the board and pinch (or Cmd/Ctrl + scroll) to zoom. With a mouse, the
wheel zooms, and Space or the middle button with a drag moves the board, as does
the **Hand** (H). Press N to put a note on a
file, a frame or the set, or A to mark a part of a picture, and **Send** to hand
the notes to Stagehand. **Read for** in the grid and the list lights up one part
of every caption, so that a missing or different wording stands out.

Everything can be undone and is saved as you go, in `user/continuity/datasets`.
A set you remove is moved to `.removed` there, and your own files are never
changed.

## Game Forge

Keeps a game's art in one **project**: its look, the engines it exports to,
and the list of assets, each a recipe plus the pictures it was made from.
Projects live in `output/continuity/forge/<project>/`, with a `MANIFEST.md`
the forge writes from the asset list. Everything the bench does can also be
done from a shell with the `continuity-forge` skill's `forge.py`, which is how
an agent plans and builds a game's assets.

Opening the forge shows **Your games** and **Start a new game**. A new game
asks for a name, **How it looks** (painted, flat, toon, pixel or pbr) and
where it **Exports to**: Generic (PNG + Aseprite JSON), Godot 4, Tiled, LÖVE,
Game Boy, Game Boy Color, GB Studio, glTF. A pixel project for a Game Boy
starts on the Game Boy's four greens. The project's name in the bar switches
to another game.

**Project** (top right) opens the game's settings in a drawer: the **Style
sentence** added to the end of every description, the **Palette** (press a
swatch to take it out, the last well to add one), the **Pixel size** of a
pixel project, the look and the engines.

The bench has two pages, **Assets** and **Poses**.

### Assets

The shelf down the left is the game's asset list, grouped into characters,
sprites, tiles and so on, each with its picture. The mark at the end of a row
says where it stands: a ring is planned, a dot is made, a square is exported
to every engine, a dashed ring is stale (its recipe changed after its
pictures were made). A name in bold is one nobody has looked at since it was
made. **New** adds an asset: pick what it is, name it.

Pick an asset to work on it. The glass in the middle shows its **Contact
sheet**: the masters, then what each engine makes of them, at a whole-number
zoom so pixel art is not blurred. The inspector on the right is the asset:

- **Masters**: **Make** renders the asset on ComfyUI from its recipe and the
  project's look, on the project's still model (Qwen Image 2.1 by default),
  and the result becomes its masters when it lands; the row's mark spins while
  it is on the queue. **Make again** renders it on a new seed, written into the
recipe so it can be made again; the old set is kept in `.versions/`.
  **Make N** at the top of the shelf renders every planned asset that can be
  made. Characters come out as a model sheet (neutral pose, limbs clear of the
  body), icons and interface pieces as one thing alone, and anything with
  alpha is asked for a transparent background, which Qwen Image 2.1 draws
  itself. The project's style pictures are passed for their look only; turn
  **Style pictures** off on an asset whose model cannot read them (Krea 2
  refuses them without a reference LoRA). An icon or interface set is one render per
  name, on one seed. Sprites, seamless tiles, parallax layers, materials and
  sounds are not made here yet.
  Or bring pictures in: **From disk**, **From ComfyUI**, or drop pictures
  anywhere on the bench, and they become the asset's masters. The set they replace is kept
  in `.versions/`. Sprites, characters and icons need transparency in the
  picture. One picture can hold a whole set: a sprite sheet with a row per
  animation, or a grid of icons or tiles.
- **Recipe**: the asset as a form. The description, then the kind's own
  fields: which character a sprite animates, frame size, its animations (name,
  frames, speed, loop), how many ways it faces, tile size, how a tile wraps.
  **More settings** holds the rest (master size, seed, model, anchor, layer,
  per-engine overrides, notes) and **Edit the whole recipe as JSON**. Each
  field saves when you leave it; a change marks the asset stale until it is
  exported again.

In the foot, pick an engine. **Check** tests every made asset against that
engine's limits (colours per tile, unique tiles, sprites per line, sheet
size) and lists what breaks; **Problems** shows the converted picture with
the broken tiles outlined in red. **Export** writes the engine files into
`build/<target>/`: PNG sheets with Aseprite JSON everywhere, plus Godot
`SpriteFrames` and `TileSet`, Tiled `.tsx` and `.tmj`, a LÖVE Lua table, and
indexed PNGs for the Game Boy tools and GB Studio's `assets/` folders.

### Poses

A **pose set** is an animation before it has a character in it: one
mannequin pose per frame, the body it is drawn on, and its speed. The sprite
render draws your character into these poses. The mannequin, its posing and
its FBX import are [VNCCS Pose Studio](https://github.com/AHEKOT/ComfyUI_VNCCS_Utils)'s,
built into the pack; you do not need it installed.

- **New** starts a set from a standing figure, or as a copy of the one open.
  **Import an FBX clip** (or drop one on the page) brings in a whole Mixamo
  animation, retargeted onto the mannequin in place, one frame per pose at 12
  fps. Each frame is stood on the ground, so a crouch crouches instead of
  floating, and the clip is turned to face forward. **Paste from Pose Studio** takes its `pose_data`, a pose, or a list of
  poses.
- On the stage, click a joint and drag its rings to turn it. Right-drag
  orbits, middle-drag pans, scroll zooms. Ctrl/⌘ Z undoes the last drag on
  this frame, with Shift to redo.
- **Symmetry** (or M) poses both sides at once: turn the left arm and the
  right one turns with it, as in a mirror.
- The view pad in the stage's corner is a cube unfolded: **Top**, **Front**,
  **Left**, **Right**, **Back**, and **Sprite camera**, which shows exactly
  what Draw frames will draw, with the frame drawn as a box. The number keys
  do the same, as in Blender: 1 front, 3 right, 7 top, 9 the other side of
  the view you are in, 0 the sprite camera.
- The strip under the stage is the frames. The frames either side of the one
  you are on are ghosted on the stage (blue before, green after; **Onion
  skin** turns that off). **Play** or Space plays the set at its speed; the
  arrow keys step through it. **Duplicate**, **Flip**, **Reset** and **Delete**
  act on the frame you are on (Flip swaps left and right, so a walk's second
  half is its first half flipped), and the **+** at the end of the strip adds a copy of
  it.
- **Keys** let the bench draw frames for you. A key is a frame you pose;
  every frame between two keys is drawn between them, and moves when you
  change either key. A new set has every frame as a key. Press **This frame
  is a key** (or K) on a frame to un-key it, and it is drawn from its
  neighbours from then on; keyed frames carry a diamond on the strip, drawn
  ones are paler. In a set with keys, the **+** adds an in-between, and
  posing an in-between makes it a key. **Into the next key** is how a key
  moves on: Even, Ease in, Ease out, Ease in and out, or Hold (stay until
  the next key, for held frames). **Loop** carries the last key back into
  the first, for a cycle such as a walk.
- **Body** sets the mannequin's build for every frame. Match it to the
  character's proportions.
- **Sprite camera** is how Draw frames sees the set. **Facing** turns the
  whole set to draw another direction of the same animation (the ring is the
  floor seen from above, with you at the bottom). **Looking down** tilts the
  camera to the game's: Side-on (0°) for a platformer, Three-quarter (30°)
  for an RPG, High (45°), Top-down (89°). Every sprite in a game shares one
  camera. **Look through it** puts the stage's view there. **Draw frames** draws every frame as the sprite render will see it,
  into the project's `build/poses/`; **Drawn frames** shows them, and the bench says which frames cut the figure off. Drawing
  needs a ComfyUI tab open in a browser, which the bench always is.

Every edit is saved as you make it, to `poses/<set>.json` in the project.
Agents pose the same sets from the command line, by joint and in words
(`elbow_l.bend=90`, `shoulder_r.raise=150`, `hand_l=fist`), with the same
keys; the skill's `forge.py joints` lists the words.
Mixamo clips are yours to import: Adobe's terms let you use them in a game,
not share them, so the pack ships none.

Drawing a character into a pose set is not in the forge yet: render it with
the node or the render skill and import the frames.

## Neural refiner (DLSS 5)

NVIDIA's DLSS 5 neural renderer, run outside a game through the open-source
[MLX-DLSS](https://github.com/iamwavecut/MLX-DLSS) port (Apache-2.0), as a
**material pass**: skin, hair, fabric, contact shadows and subsurface,
re-drawn at the size the picture already is. It is not an upscaler — the port
measured DLSS Super Resolution and left it out, because without a game's
motion vectors it loses to Lanczos. Expect strong results on figures and
faces, and odd ones on flat, graphic or abstract work: it was trained on game
frames.

![Each style preset at its default, against the source, at 1:1](img/dlss-presets.png)

**The two models.** NVIDIA replaced the network DLSS 5 launched with in October
2026. `small` is the new one: under half the blocks and about twice as fast.
`original` is the old one, and the picture above was made with it. `auto`, which new work
starts on, runs the newest you have extracted. A piece or a saved setup from
before there was a choice goes on using the original. Which of the two looks better on generated pictures
is not something this pack has measured, and the port has no comparison of the
small one against the driver, so try both on something of your own.

**What the model is asked for.** `structure` is how much surface it draws,
`tone` how much it relights, and 1 on each is what the driver asks for. With
**treat skin separately** on, the model finds skin by itself and draws it at a
`skin strength` of its own. These go in with the picture; `detail`, `colour`
and `blend` below them weigh the answer that comes back.

**The setups that come with it.** *AI faces* asks for more structure and twice
as much on skin, which is what
[ComfyUI-DLSS5-Enhancer](https://github.com/Blueforcer/ComfyUI-DLSS5-Enhancer)
runs on generated pictures. *Subtle* is the restrained end of the game presets,
from [DLSS5-preconfigured](https://github.com/eziogg/DLSS5-preconfigured). Both
keep colour at 0, for the reason below, where theirs do not. Neither touches
the model, the scale or the precision. Your own setups sit beside them.

**The presets and what they open at.** `standard` is what the driver runs;
`natural` and `cinematic` move the model's style index one and two steps; and
each arrives with its own opening strengths, measured on stills rather than
taken from the model's own answer. That answer is 1 on both strengths, and on
the colour half it is a grade: at 1 it darkens skin, flattens knitwear and
muddies brick, which is a tone change nobody asks a material pass for. So every
preset opens at colour 0, where the tone is left alone and the material work
survives — `standard` and `cinematic` at detail 1.25, `natural`, which is the
most eager of the three on skin, at 1. Switching preset carries the new one's
strengths onto any dial you have not moved yourself.

`neutral` is the exception, and it is not a style: upstream defines it with the
model's tone *and* structure at zero, so detail and colour have nothing to scale
and the pass comes back within half a level of the source whatever they say. It
is there to turn the character off, not to tune.

Above detail 2 the pass stops describing material and starts inventing it —
skin goes waxy, brick embosses, and lit edges pick up blue-orange fringes — so
the dial stops at 4 rather than at the model's own 8.

It is available wherever this pack handles a picture:

- **On a pre-stage still** — the `DLSS 5` pill on the sampler row, with the
  preset, the detail and colour strengths, the blend, and a processing scale
  (the network run on the picture resampled up and brought back; finer at 2,
  about four times the memory).
- **On a render** — the same pill on the Creator and the Timeline. Every pass
  is refined after the whole reel is finished, with the previous frame's
  result reprojected into the next through optical flow, so a clip does not
  boil. Where the flow cannot be trusted, such as what a moving arm uncovers,
  the frame is drawn afresh. It runs after ReDetail if that is on, at whatever size the frames
  leave at, and a clip always runs at its own size.
- **On the upscale bench** — the Refine entry, and the Then refine switch on
  the other two.
- **As a node** — *Continuity Neural Refine (DLSS 5)* takes any IMAGE and an
  optional MASK. The mask drives where it refines, per pixel.

Memory is about a gigabyte of VRAM per megapixel of the picture at float32,
half in the fast precision, and the processing scale multiplies it by its
square. Every surface prints the estimate before it runs.

**Setting it up.** Nothing of NVIDIA's ships with this pack. The weights live
inside `nvngx_dlssnr.dll`. File version 310.9.16.0 carries both models;
310.8.0.0 carries only the original. NVIDIA publishes the newer one in
[RTX Remix 1.6.1](https://github.com/NVIDIAGameWorks/rtx-remix/releases/tag/remix-1.6.1):
download `rtx-remix-for-x64-games-release-remix-1.6.1.zip` and take the DLL out
of it. Games that carry DLSS 5 have it too. The public Streamline and DLSS SDKs
do not. On the settings page, under *Neural refiner*:

1. Point the box at your DLL and press **Check**. The file is hashed and
   compared against the port's table; only those two builds are accepted.
2. Press **Extract weights**. The port's extraction code runs locally and
   writes one file per model into `models/dlss/`. The DLL is never read again,
   and nothing is downloaded at any step.

If you set the refiner up with the older DLL, do both again with the newer one
to add the small model.

The pills and the bench say what is missing until that is done. The port's
code travels with the pack (`creator/mlxdlss/`, Apache-2.0, re-synced by
`tools/vendor_mlxdlss.py`), so there is nothing else to install. Its accuracy
figures — within 0.005 of the driver on game renders — are for the original
model, and its own, not this pack's. Optical flow for the clip history uses OpenCV where a ComfyUI already
has it and falls back to zero motion where it does not; the log says which.

## Chat

A room where you talk to the refiner model and it makes the pictures and the
clips: *"a fox in a snowy wood at dusk"* gets you a still, *"now a clip of it,
she looks up"* gets you a shot built on that still, *"bluer"* gets you another
still. The model writes what you would have typed into the prompt box, and that
text goes to the compiler as typed — there is no second rewrite in between.

What it makes is an ordinary render. It goes on the same queue, Cancel reaches
it, the progress bar under the card is the real one, and the finished file
lands in your output folder beside everything else, with the blob that made it
in its metadata.

A turn the model did not answer (the server down for a moment, a reply that
could not be read) is asked again by itself, twice more, and the thinking row
says so. One that stays failed has **Ask again**. A render is never queued
twice this way: only the model's answer is asked for again. The room and
[Stagehand](#stagehand) ask and draw their conversations with the same code
(`web/creator/talk.js`), so this is true of both.

Each render gets a handle — `pic-1`, `clip-2` — and the handles are how you ask
for a change: cite one and the model builds the next request on it. "It" and
"that" mean the latest thing made, which the model is told; a handle you write
is the one used, whatever the model would have picked. A still cited plain on
a clip is that clip's start frame. Press the handle under a card to drop its
chip into the box. The paperclip, a paste and a dropped file all upload into
`input/continuity/chat/` and get a handle of their own.

**The first time, the room asks three questions** before anything else: who
does the thinking, what does the drawing, and what shape things come out in.
It looks at the machine first — the text encoders on disk, whether LM Studio
or Ollama is running, which families have every file they need in the model
folders — so each question opens with the answer already found, and the
found answer is one press. Every place the model can run is a chip that
opens the same form with that place's list in it: *Inside ComfyUI* lists the
text encoders, a running server lists what it has loaded, *A hosted API…*
takes a provider and a key and lists what the key can reach — nothing is
typed that can be picked. The families question offers the two the disk is
complete for; *Let me choose…* shows every family with how many of its files
are here and a row per file to change. When the three are answered the room
opens as usual. What was decided is on the pills and behind the gear, where it
can be changed, and *Set up again* behind the gear asks the three afresh.

The answers are the machine's, not the room's: the files picked per family go
to the same memory a node fills its empty weight rows from, and the model goes
to the same refiner settings the Refine button reads — so a node dropped on
the canvas afterwards opens set up, and a file picked on a node is what the
room renders with next.

**Nothing said is thrown away.** The pencil under one of your messages takes
it back into the box; the message and everything after it are dimmed until you
send, and *Cancel* over the box leaves the conversation as it was. The arrow
under a reply asks for it again. Either way, what came before is kept as a
version: under the message that changed, the arrows and a count (*2 / 3*) step
between versions, and a small picture per version — the last thing it made —
jumps straight to it, with what it asked on hover. Each version takes along
everything after it, renders and further versions included. Only the version on
screen is the conversation: it is what the model reads, and only its pictures
can be cited. Chats saved before this kept only the version on screen; their
other renders are still files in your output folder.

**Conversations are kept.** Every chat is saved as you go, and the panel on
the left lists them under the day they were last touched, each row carrying
the last thing it made as a small picture. Press one to reopen it — the
transcript, its stills and clips and their handles come back as they were, and
a render that was still sampling when you left is picked up where the queue
got to. *New chat* starts another; the pencil on a row renames it (the name
is the first message until you change it, and the name in the bar is the same
door); the bin deletes it after one confirmation in the row. Deleting a chat
does not delete its renders — they are files in your output folder. The
panel folds away behind the icon beside the crumb, and on a narrow window it
opens over the transcript instead of beside it. Chats live in ComfyUI's
per-user data, so they follow the user across browsers.

**The chat renders from its own piece.** Nothing on the canvas is in a chat
render, and nothing a chat renders is written onto the canvas. A clip is a
fresh piece of the room's video family with the chat's cast on it, the
family's pinned LoRAs on its stack, and the files the conversation cited; a
picture is a fresh pre-stage of the room's image model the same way. The
files each family loads are the machine's picks, the ones a node fills its
weight rows from. What a render *samples on* — the steps, the guidance, the
schedule, the accelerators and the turbo switch — follows the piece on the
canvas, so a draft in the room samples the way the piece beside it was tuned
to. A piece on another family than the room's has nothing to follow, and the
room samples on its own family's defaults.

**Unless you pin a side.** The pin beside *Pictures* or *Clips* in the gear
takes a copy of that row for the room alone: the gear edits the copy, the
node keeps whatever it is set to, and the two can differ — a strip tuned for
a long render on the canvas, a fast draft row in the room. The copy is
remembered per machine with the rest of the room's choices; pressing the pin
again drops it and the room follows the node's row again.

What is the room's own is in the composer's foot and behind the gear:

- **Which model.** *Pictures* is the image model a picture is drawn with,
  *Clips* the family a clip is made on — the room's two choices, remembered
  per machine and never the node's. A third pill, *Edits*, appears when the
  image model needs an edit LoRA to follow a picture (Krea 2, MOSS-Image,
  Ideogram 4.0), and lists every image model, that one included. Left on
  auto, with no edit LoRA of its own to use, a message that changes a picture —
  *bluer*, *make her coat white*, *@pic-2 in the look of @pic-1* — is drawn
  on that model
  instead: Flux 2 Klein when your models folder is complete for it, else
  Qwen Image Edit when it is, unless you pick one on the pill. The
  assistant is told only that a
  picture can be changed, not which model does it; a picture being changed
  keeps its own shape, and a picture cited for its look, its person, its
  scene or a thing in it is drawn from rather than changed. Where neither
  has its files, the image model itself is used.
- **Krea 2's pictures.** Krea 2 follows a picture through an edit LoRA,
  best a [Krea 2 Edit V2](models.md#references-krea-2-edit-v2) one, and the room
  puts the right one on by itself when it is in `models/loras`: General Edit
  for a picture you ask to change, Identity Edit for a person (a cast
  member, or a picture cited `:person`) put somewhere new, into the other
  picture if you cite one. A LoRA you pinned to Krea 2 is used instead.
- **The shape, the seed and the two sizes.** A message names a shape; this
  is where one starts. The seed is the room's own — the simple view's
  die-and-mark pill beside the shape: roll one now, press the mark to type
  one or to choose whether it is kept for every render or rolled after
  each. The short edge a picture is drawn at and the short edge a clip is
  sampled at are separate, because they are separate canvases.
- **The gear** is the two sampler rows: the steps, the guidance, the
  schedule, the accelerators and the turbo switch — the node's own pills
  over the node's own blob while the room follows it, so a change on either
  side shows on the other, or the room's copy alone once pinned. Under
  them, the room's own two: the **Verbosity** dial and a **skill** file.
  The model's prompt is the render's prompt — nothing rewrites it on the
  way to the queue — and the dial is how much the model may add beyond
  what you said: the light, the lens, the textures, the sound, without
  changing what you meant. At *rich*, it makes sensible production choices
  for details you left open rather than merely repeating the request. At the
  left it writes as it always has; each
  step up is a fuller block of prompting, *a little*, *more*, *rich*. The
  skill is a file from the node's skills folder appended to the room's own
  prompting, which is where a family's own way of prompting goes, and is
  followed by the dial's requested length, so *rich* still means rich. *Set
  up again* asks the three questions afresh.
- **The model** is in the bar — this ComfyUI, or a server you already run.
  On a local backend, the Thinks with popover can pin the LLM to a device
  offered by ComfyUI-MultiGPU. Its **Reply length** slider sets the maximum
  generated tokens for a chat action; it avoids cutoffs but does not force a
  longer response. The same chat prompt and generation controls are used for
  an in-process model and a server model.
- **Magic prompt**, in the model's popover, is for pictures on Ideogram 4.0.
  Ideogram was trained on a structured JSON caption rather than a sentence,
  and without this the room wraps its sentence into the smallest caption
  the format allows. With it on, a second reply runs Ideogram's own
  published magic prompt over the sentence and writes the full caption: a
  summary, the background, and each subject and each piece of lettering as
  its own element. Words you put in quotes come back as the lettering,
  letter for letter, and a `{day|night}` choice stays a choice for the
  seed; a caption that breaks either is asked for again once, and a second
  failure is said rather than rendered. The caption is on the back of the
  card, under the sentence. It is a long reply, so it runs to the refiner's
  reply length rather than the room's, and Ideogram's own notes say the
  instruction was only tried on a large model. **Keep boxes** keeps where
  it placed each element in the frame, which Ideogram drops by default.
  On Flux 3 Klein the same switch runs BFL's prompt upsampler instead: the
  sentence becomes the full scene caption Klein was trained on, and with
  pictures in the still the upsampler sees them and writes the edit against
  them. Its caption is plain prose, and Keep boxes does nothing there.
  On Ideogram 4.6 the switch writes nothing on the turn: the model ships its
  own magic prompt, a LoRA over the text encoder the render already loads,
  so the still is sent with the prose and the render writes the caption
  itself, looking at the pictures. The caption comes back with the picture
  rather than on the back of the card, and Keep boxes does nothing there.
  Pick the magic-prompt LoRA in the pre-stage's weights pill first.

The families, the shape, the seed, the sizes and any pinned row are
remembered per machine; the cast and everything made are the chat's, saved
with it.

**A conversation is not all or nothing.** The pencil under a message of yours
takes it back into the composer, with what went with it, and drops
everything from it on — sending is what commits the change. The arrow under
a reply asks the model again from there. A render that failed has *Try
again* on its card, and a turn that failed before there was a reply has *Ask
again* under the error. Cutting the conversation back cuts the ledger with
it: a picture made on a turn that is no longer in the conversation is not
offered to the model again, and handles are never reused. None of it is
offered while a render is still on the queue below that point.

Under a finished card: its handle, which drops a chip into the box; on a
still, **→ start**, **→ end** and **→ ref**, which drop the chip already
saying what the still is for; and **Retake**, which runs the same request
again on a new seed without moving the room's. Retake and *Try again* draw
on the models the room is set to now, not the ones the first take used: a
still made on Krea 2 and retaken after the pill moved to Qwen is drawn on
Qwen. The corner button turns the
card over onto its slate — the prompt as asked, what the sampler read, the
seed, what it opened from — and two presses on the picture open the loupe.

**The thinker's seed.** *Thinks with* has the same seed as the Refiner:
fixed, asking again gives the same reply; *new every time*, each ask is a
fresh roll. It works in-process and on servers that take one (LM Studio,
Ollama, OpenAI, OpenRouter); Claude's API has none, and the popover
says so. It is not the render's seed, which is the room's own die.

**On one GPU.** A model running inside this ComfyUI shares the card with your
renders, so a reply waits behind whatever is sampling and the room says so
rather than spinning. A server — LM Studio, Ollama, anything
OpenAI-compatible — is the better setting on a single card, and the rail says
that too.

**The composer is the node's prompt box.** `@` cites what the conversation
has made or attached and who is in its cast — and offers the cast library,
so typing `@ver` and picking Vera casts her onto the chat's piece with her
files, exactly as it does in the node's box. `/` brings in a look from the
style atlas, somebody from the cast library, or a file from the input
folder. A file picked this way is attached to the next message with a handle
already minted, so the sentence can cite it at once. Enter sends;
Shift+Enter breaks the line.

**The cast is the chat's.** Somebody cast here lands on the chat's own
piece, saved with the conversation, and the model is told who is cast and
what they are built from. Write *"@anna walks down the street"* and the
model keeps `@anna` in the prompt exactly as written: the name is the whole
citation, and the compiler expands it into her pictures and her definition,
as it does for a shot typed on the node. The model never casts anybody
itself. A cast member in a still is their first picture cited where the name
stood, with their description after it.

**Say what a picture is for.** Press a file's chip in the box and pick: the
next clip's **start frame**, its **end frame**, **a reference**, or what it
is cited for — its look, who is in it, where it is, a thing in it, the
action; on a clip, the camera move or carrying on from it. The chip reads
`@pic-2:start`, the model reads the same, and the server refuses anything
else by name. The **→ start**, **→ end** and **→ ref** doors under a finished
still put that chip in the box for you. A picture cited plain opens the
clip if nothing else does; the model writes the suffixes too when your
words ask for them — "in the style of that one" becomes `pic-2:style`.

**Shots on a strip.** *"Now the next shot: she turns and walks away"* puts a
card after the last clip and continues from its last frames — the seam a
card added on the node would open, live on both tracks with the family's
medium blend. Only the new card is sampled: the earlier shots are held on
the takes they already are, the way kept takes are on the timeline, and
the clip on the card is the whole strip so far. *"Redo the second shot,
darker"* replaces that shot; a new shot after an earlier one cuts the strip
there, as edit-and-resend cuts the transcript. A clip asked for with no
"next" starts a new film of one shot. The strip's seam widths, restore and
one-pass mode are the timeline's own controls; the finished clip's file
carries the whole piece in its metadata, and the gallery's Renders is
where it goes back onto a node.

The room's handles are `pic-N`, `clip-N` and `snd-N` — a namespace apart
from the `img-N` a cast member's files land under on the chat's piece, so a
picture the conversation made and a picture somebody is built from never
share a name.

Not in it yet: no captions of what a render actually shows, and no
streaming.

## Contact sheet

On the pre-stage's rail. Lays nine frames of a clip out as one gutterless
picture, so an edit model (Qwen Image Edit or Flux 2 Klein) can be asked about
a whole shot at once and holds the subject across the tiles. The same tool
cuts the edited sheet back into nine frames in the input folder. Browser-side
arithmetic: no queue, no weights.

## Presets

**Presets** on the rail saves a setup you can put back: a whole piece, one
shot off a strip, a pre-stage, or one cast member. Applying is per-section:
tick just *look* and *speed* to drop a canvas and a step count onto a shot you
already wrote, leaving the prose alone. A preset saves the sampler row of the
family it was made on and won't push it onto another family's shot. **From a
render** turns a finished MP4 or PNG back into a preset, from the workflow the
file already carries.

The list on the left narrows the cards: starred, yours, built-in, your own folders,
and one row for each model you have presets for. Press a card to see it on the right,
where you choose what to apply. Presets without a picture are small tiles under the
others. To file a preset, drag its card onto a folder, or type a name beside the folder
icon in the panel on the right. A new name makes the folder, `Ads/Spring` makes one
inside the other, and dropping a card on **All** takes it out again. Each tab reopens on
the shelf, the preset and the place you left it on.

The library ships a few starters, each with a picture of what it draws. **Character
sheet — Qwen Image 2.1** and **Character sheet — Krea 2** put a costume
designer's turnaround board on the pre-stage — three full-body views, six
heads around a full turn, a row of close-ups on the eyes, a hand, the feet,
the body's surface and whatever else the full-body views show — at 16:9. Replace the first line with your
character, in whatever medium you name (a photograph, an oil portrait). On
Qwen Image 2.1 you can instead attach a picture of them and write `@` their
handle there: the sheet then takes its face, outfit and style from the
picture. On Krea 2 the same works with Krea 2 Identity Edit on the stack,
which was trained on character sheets; without it the character is prose.

Two more put a **storyboard** on Qwen Image 2.1 — **Storyboard, 4 shots**
and **Storyboard, 6 shots**: one character across that many 16:9 panels on
one landscape sheet, 2×2 or 2×3.
Pick the card by how many shots you want; the count is fixed in the prompt
because the model will not take it from the list (asked for "one panel per
shot listed" it pads the sheet out to twelve, whatever the list's length).
Replace the first line with your character, or attach a picture and `@` its
handle there, then rewrite the panel lines — one shot each, opening with the
shot type (wide establishing, medium, close-up, over-the-shoulder, low
angle). The last line is the look; name a pencil sketch there for a drawn
board. There are no panel numbers on purpose: the model prints them wrong
more often than right, and the grid fixes the reading order without them.

**Same person, next shot — Qwen Image 2.1** is the continuity errand: attach
the frame you already have and `@` it in the first line, which says who stays
the same; write what changes in the second — pose, angle, place, light — and
the render starts from that picture rather than from noise.

**Splat capture — 10 s orbit** is a piece preset for H3 and LTX 2.5: one shot
in which the scene is frozen and the camera slowly circles the subject, made
to be turned into a [gaussian splat](#splats). Replace the first line with your
subject and render, then drop the clip on Splats › Scene. It replaces the
piece's shots, so attach a start frame after applying it. On one card of a
strip it brings only the words; set the length yourself.

## The library

The last tab of the preset window is a library of phrases for prompts, each
with a picture: **Clothing**, **Pose**, **Expression**, **Camera**,
**Lighting**, **Location** and **Style**. Four entries ship in each of the
first six. The rest are the ones you and Stagehand add.

The categories are down the left, each with the number of entries it holds, and
Style's folders are under it. **All** shows every category at once, and the rows
above them show what is starred, yours, Stagehand's or built-in. The line of tags
over the pictures narrows them further: press a tag, and press it again to clear it.

Press a picture to see it on the right with its words. **+** on the picture, a
double click, or **Add to** on the right adds its words to the prompt; the same
again takes them out. The words go at the end of the prompt after the category's
name ("Lighting: low, warm sunlight…"), as ordinary text. Under the entry is the
list of what is on the shot. Change the words by hand in the prompt and they are
yours: the entry leaves that list, the text stays. A style is different: it goes at
the front, one at a time.

In the prompt the words show as a **pill** with the entry's name. You can also
add one there: type `/` and part of a name (`/coat`), or `/` alone to choose a
category, and it goes in where the caret is.

| On a pill | What it does |
|---|---|
| Press the name | shows the words, and folds them again |
| Drag it | moves it to another place in the text. A style stays at the front |
| Press the arrows | lists the rest of its category, with a search. Picking one swaps it |
| **Edit the words here** | turns the pill into ordinary text. Until you change a word, it is a pill again the next time the node opens |
| **Take it out**, or Backspace beside it | removes the words |

Copying a pill copies its words. Changing an entry in the library does not
change prompts that already have it: they keep the old words, as plain text.

For clothing, objects and places, **As reference** casts the preview as a reference
picture instead of adding the words. It needs a preview, and is offered for the
whole film and the pre-stage, not for a single shot. On a style of the atlas it
casts the look's frame, for the whole film.

**New entry** adds one of your own: a title, the words, tags, and a preview
that is rendered as soon as you add it. On the page of one of your entries each
field is saved as you leave it, and **Save** goes back to the cards; changing
the words draws the preview again. Built-in entries cannot be edited, but
**Duplicate to edit** gives you a copy that can, and the same goes for a style
of the atlas. **New category** makes a category, with a choice of what its
previews show; the pencil on its row changes it.

**Preview settings**, at the top of the window, holds what you set once.
**Preview model** is the image model that draws the previews. It starts on the
family your pre-stage is set to and goes along with it; pick another and that one
is used until you change it. With no pre-stage, or one whose model is not set up,
it is the quickest one installed. **Preview figure** chooses whose previews you
see, and the last setting is whether Stagehand may save what it writes. The
entries that ship have no previews until you draw them, with **Draw missing
previews**. Previews are ordinary renders on ComfyUI's queue.

Everything is kept in ComfyUI's `user/continuity/library/`, so an update of
Continuity does not touch it.

## The style atlas

![The style atlas](img/style-atlas.png)

The library's **Style** category is a catalogue of **941 looks**, indexed from
[ostris/minimax_h3_1k](https://huggingface.co/datasets/ostris/minimax_h3_1k)
by [hoodtronik's Style Atlas](https://github.com/hoodtronik/minimax-h3-style-atlas),
each with the frames it was cut from. They aren't adjectives somebody thought
of; they're the exact strings the model was captioned with. Applying one swaps
the lead of your prompt rather than stacking on top, so trying six looks gives
you six prompts, not six paragraphs. The atlas is vendored (about 40 MB, most
of this repo's size) and nothing is downloaded at runtime.

## LoRA manager

A full-screen manager over `models/loras`, with cards built from whatever
sidecar metadata sits beside each file (CiviMeta, Civitai Helper,
ComfyUI-Lora-Manager formats all read). Per-LoRA strength, trigger words
prefixed at compile time and shown under the chips, versions grouped per
model, favourites, and saved stacks. Strengths you set are remembered.

Folders, favourites and recently used files are down the left, and fold away
into a button. The manager reopens on the folder and the card you left it on.
**Checkpoints** shows diffusion models, checkpoints, text encoders and VAEs the
same way.

### Clearing out models

**Organize** (the checklist button beside the search) lists every file of the
folder, for LoRAs and for each kind of checkpoint. It shows how often a file was
used, when last, when it was added and its size. Press a heading to sort by it;
**No use found** keeps only the files without a use.

Click to mark, Shift-click for a run. **Mark all** passes over what is starred
or in use, meaning named by the piece you opened the manager from or picked in
the settings. **Delete** first says how many files and sidecars go and how much
space that is, and deletes on the second press. Files are deleted from disk, not
moved to a trash.

**Archive** puts files away instead. They move with their sidecars to a
`continuity_archive` folder beside the model folder they were in (for a LoRA,
usually `models/continuity_archive/loras`), so ComfyUI no longer lists them.
**Archived** shows them, with **Restore** to put them back where they were, or
**Delete**. Stars and the strengths you set come back with a restored LoRA. On
the same disk archiving frees no space; you can move the archive folder's
contents to another drive yourself, but they are only listed while they are there.

Sidecars are the previews, galleries and metadata files other tools leave next
to a model. Only those named after the marked file go. A sidecar shared by two
formats of one model stays until both are deleted. ComfyUI-Lora-Manager's
central example-image folder is left alone.

Uses are counted from this version on, for every workflow you run, not just
Continuity's. The first time you open Organize it also reads the renders still in
your output folder. Renders you deleted, or saved elsewhere or without metadata,
cannot be counted, so *no use found* does not prove a file was never used. Other
saved workflows are not checked either.

Card labels use the existing metadata title and base-model/version subtitle by
default, including the shared title for a group of versions. To avoid inherited
training names, turn on **Settings > Interface > Skip model metadata in LoRA
cards** and reopen the LoRA manager. This preference is **off by default** and
is saved for this installation, not in the workflow.

When enabled, labels use an optional same-stem `.cm-info.json` (StabilityMatrix):
`UserTitle`, then `ModelName`, supplies the title; `BaseModel` and `VersionName`
supply the subtitle. Missing or invalid text falls back to the selected file's
basename and relative path, respectively. Switching versions updates these
local labels to that file. Turning the setting off restores the original labels.
Neither mode changes loading, triggers, strengths, grouping or detail metadata.

An explicit same-stem local preview, such as `StudioLighting.preview.jpeg`
beside `StudioLighting.safetensors`, takes priority for the card thumbnail in
either label mode.
This does not require a `.cm-info.json` file; without an explicit preview the
existing thumbnail fallbacks remain. Both companions are optional files, not
an application dependency: ordinary ComfyUI users need no StabilityMatrix
installation or configuration. **Rescan** refreshes changed companions.

Each entry names the checkpoints it claims. A LoRA that would match no keys on
the checkpoint it lands on is refused rather than quietly rendering an
unchanged video.

On MiniMax H3 each card also carries a **Soundtrack** dial. H3 generates picture
and sound together through one transformer, so an adapter conditions the audio
whether it was trained to or not. And it was: video and audio are denoised
jointly during training, so a file built from clips whose sound was silent,
scraped or absent has learned that too, and emits it under every render it is
in. The usual symptom is mumbled speech in a shot where nobody was meant to
speak. Turning the dial down damps that file's hold on the soundtrack while
leaving its hold on the picture at full strength. It damps rather than mutes:
H3 attends over video, text and audio as one sequence, so the adapter still
reaches the sound through the tower. Full is the default and what you set is
remembered per file.

## ReDetail

LTX 2.5 only: a second pass over a finished render through Lightricks' x2
IC-LoRA. It re-renders rather than resolves, inventing detail as it goes,
which is why it lives in a render's own settings and not on the upscale bench.

## Guide LoRA pass

MiniMax H3 only: a second pass over a finished render through a **guide
LoRA**, a file trained with the source clip pinned as an *aligned guide* so
the model is handed a pixel-for-pixel correspondence rather than a
description. The two published so far are
[Alissonerdx's](https://huggingface.co/Alissonerdx/Minimax-H3-ComfyUI)
`minimax_h3_lms` ("a little more sharpness") and `minimax_h3_style_transfer`,
both rank-64 files over Ref2VA, trained on ostris's ai-toolkit fork. Drop
them in `models/loras`.

The `guide LoRA` pill sits on the sampler row of the Creator and the
Timeline, beside `DLSS 5`. Switch it on, pick the file, and its caption is
put in the prompt box for you — the sharpener's published one, or the trigger
words on the file's card; a style file wants the style written there instead. Every written pass is
then generated again from noise, the whole schedule, with itself encoded and
pinned at frame 0 as one guide block, under the file. It runs at the size the
pass was written, on its own rig rather than the piece's: the published one —
8 steps of euler on the checkpoints' own shifts, with the distill the files
were trained against (`minimax_h3_ref2v_turbo_4step`, any `ref2v…turbo` file
in `models/loras`) at 1.0 beside the guide file — and on the checkpoint the
file was trained against whatever the cards route to. Without that distill
installed the piece's own turbo file stands in, and the pass is measurably
under-driven: a style comes through by half, a sharpen barely. The
soundtrack rides through untouched.

It runs over the whole reel after the last pass and before ReDetail and the
neural refiner, never inline at a seam: a sharpened tail handed to the next
shot as its anchor is a ratchet, the same one the DLSS refiner was measured
to have. Each part is generated on its own, so across a feathered seam two
generations meet; the guide is near-clean in training and the output is
locked to it, so the join is expected to hold. That is unmeasured on a real
render as of 2026-09-12, as is the pass at canvases past the 0.59 MP the
files' examples were made at.

Cost is a second full generation per pass. Nothing else is loaded: the
checkpoint, the encoder and the VAE are the render's own.

### Restyle

The style file is the same pass with a picture. Press **Restyle** on a
finished render (the palette among its tools, up while you point at it), or *Pick a look from the style
atlas* in the pill's popover: the library opens on the Style tab as a picker,
with your render's own frame on the left of a wipe and every look you press
on the right. Under it is what the file is told, in the grammar it was
trained on: the trigger, "Re-render this video in the style of the picture:",
then the look's descriptor cut into three to five attributes as chips. Strike
one, add one; a chip that names a studio or a franchise is marked, because a
name there makes the model stop looking at the picture. **Restyle this
render** writes the style file, the look's frame as the picture and the
caption onto the pass and queues the node. The written passes are cached, so
only the pass samples. The style file is found by its name under
`models/loras`; without one the button says where to get it.

