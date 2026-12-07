# Stagehand: new window, video clips, and checking its own work

Status: draft for review, 2026-12-07. Mockup: https://claude.ai/artifact/NoX6UH19qZrqAXciDFJp3H

## Problems

- The window is hard to use: OS file dialog for pictures, small thumbnails, pictures it made
  kept in a strip apart from the conversation, one line per tool call.
- Clips cannot be attached.
- It praises poor results. One cause, now fixed: it was shown its own pictures at 320 px. The
  other: the prompt asks it to report what it did and never to judge it.
- It never sees a finished render.

## 1. Window

As in the mockup.

- `+` opens `openPicker` with the Image, Video and Renders tabs. Drop and paste still work.
- Attachments show in the message and the conversation. A click opens the loupe.
- Each picture it makes is a card: Start, End, Reference, download, Retake, "what made this".
- A finished run of tool calls folds into one line.
- One message box; permissions and model are controls inside it.
- Float and side dock. The wide bottom strip is dropped.
- Chat code is not changed (decision of 2026-12-05). Shared parts go in `talk.js` or are copied.

## 2. Video clips

Native video is confirmed by the user with Bonsai and Qwen 3.8.

- Attaching: any clip from input or renders, optionally trimmed with `openTrim`.
- Before sending, the server cuts the trim and scales the long edge to 640 px (PyAV).
- Remote backend: a `video_url` content part with a `data:video/mp4;base64,` URL
  (llama.cpp since late September 2026, vLLM).
- Server without video (Ollama, LM Studio): timestamped frames as pictures, and the window
  says "this server cannot play video; it is shown frames".
- In-ComfyUI backend: Qwen3.5 and Gemma 4 take `videos=` in core. Qwen3-VL does not: frames.
- The saved conversation stores the file's path, not its bytes. `thinned` keeps the newest
  clips only (first guess: 2).
- New tool `put_clip`: put an attached clip or render on the film, to continue from or as a
  reference (for example to swap a character). It uses the roles the timeline already has.
- Sound: most models do not hear a clip. The prompt says so, and it must not comment on audio
  it was not given.

## 3. Checking its own work

### When
- After `make_image`, `make_still`, `change_picture`.
- Automatically after a render only when the person started it from Stagehand's render card:
  each shot, and the whole film when it is joined. Renders started any other way are not
  reviewed unless asked.
- On request, for anything the person points at (decided 2026-12-07): an attachment, any
  picture or clip in input or renders, a take of a shot, the finished film. By "Check this" on
  a card, by attaching it, or by naming it ("watch the last take of shot 2"). New tool
  `watch(what)` resolves the name and shows the model the video or picture.

### How
The check is a separate model request with its own prompt and no conversation history, so the
reviewer is not the author defending its work. It is given:

- the person's own words asking for it, and the shot and film text;
- the result: the picture at full size, or the clip as video;
- the references: cast pictures, start and end frames, and for a shot that continues, the last
  frames of the shot before.

It answers in a fixed order, defects before verdict:

1. What is actually in the result, described without reading the request first where the
   backend allows two turns.
2. Each thing that was asked for: present, missing or wrong. With a time for clips.
3. Defects: faces and hands, identity against the references, objects or clothes that change,
   motion that jumps, unwanted text.
4. Verdict: `pass` or `fail`. Any missing request or visible defect is `fail`.

The window shows the list and the verdict, then asks what to do with `ask_person` (section 4).

### After a fail
Always ask (decided 2026-12-07). No automatic retake.
- Pictures: it asks which faults to fix, then retakes.
- Renders: it asks, prepares the change and offers a render card. It never starts a render.

### Measuring it
A small set of pictures and clips with known defects, plus some good ones, run by
`tools/stagehand_bench.py` against a given `--url` and `--model`. Report caught defects and
false alarms. Prompt changes are judged on these numbers.

## 4. Questions with choices

New tool `ask_person`, always allowed (it changes nothing).

- 1 to 4 questions, each with 2 to 4 options. An option has a short label, an optional line of
  explanation and an optional picture (a made picture, an attachment or a frame of a take).
- A question says whether one or several may be chosen. "Something else" with free text is
  always there; typing in the message box also answers.
- The turn waits. The film is unlocked while it waits, so the person can look and change
  things; the answer goes to the model with the scene as it then stands.
- Stop ends the turn. A saved conversation reopened with an unanswered question shows it as
  expired.
- Prompt: ask when the choice is the person's and changes what happens next. Not for things it
  can read from the film, and not to confirm what was just asked for.

## As built

Differences from the text above:

- Only an obvious fault fails a check, not any visible defect.
- There is no `watch` tool: `look_at` takes the name, with `check` to have it checked.
- After a failed check the app asks, not the model.
- A model in ComfyUI is given frames, not video.
- The finished film is checked at its continuing joins, not as one clip.
- A render's check reads the shot and film text, not the person's messages.
- The bench cases are not written yet.

## Order of work

1. `ask_person`, then the review step for pictures and its bench cases.
2. Clips: attach, send, `put_clip`.
3. Review of renders.
4. Window.
