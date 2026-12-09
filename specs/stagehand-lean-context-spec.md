# Stagehand: lean context and a tool index

Status: agreed 2026-12-09, not implemented. Replaces the context and tool parts of
`stagehand-one-agent-spec.md`. One agent and one conversation stay.

## Problem

- The system prompt (`creator/prompts/stagehand/stagehand.txt`, ~1,500 words) opens with
  "You build and change a film" and is mostly film rules. Pictures read as secondary.
- Every message carries the whole film (`sceneText`), small pictures of the cast and of every
  attached frame and reference (`castPictures`, `attachedPictures`), and one sentence saying which
  screen is open. On the pre-stage, a request for a still gets tied to whatever shot is loaded.
- `make_image` and `make_still` split one job. The word "still" leads to `make_still`, which
  needs a shot.
- All ~50 tools are sent with full descriptions on every exchange.

## Decisions

1. **Identity.** The prompt says Stagehand is an assistant in a ComfyUI node that makes and changes
   pictures, shots, films and 3D sets with the person. No kind of work ranks above another.
2. **One picture tool.** `make_picture` replaces `make_image` and `make_still`. The picture is
   made on the pre-stage and goes nowhere else. Putting a picture on a shot (start, end, reference)
   or on the film is a separate tool call, made only when the person asks for it.
3. **Screen-only context.** A message carries:
   - the person's words and attachments;
   - the state of the open screen, kept short;
   - nothing about the rest of the node. The film, other shots, cast and sets are not mentioned
     unless the person refers to them; the model then reads them with a tool.
4. **Pre-stage state** = its prompt, model, aspect, the picture it shows now, and the pictures
   loaded into it. Cast members only if the prompt names them.
5. **Screen changes** are one line ("The person moved to the timeline."). The new screen's state
   comes with the next message. The old screen's state is not repeated.
6. **Tool index.** Every tool is listed in the system prompt by name with a one-line description.
   A small core is loaded from the start with full descriptions:
   `load_tools`, `look_at`, `ask_person`, `make_picture`, the shot tools (`add_shot`,
   `change_shot`), and the read tools for the film (`see_film`, `see_shot`).
   `load_tools(["name", ...])` loads others by exact name; they are sent with full descriptions
   from the next exchange on, for the rest of the conversation.
7. **Rules move into tool descriptions.** Join rules go with `set_join`/`add_shot`, cast-picture
   rules with `add_cast`, 3D conventions with the blockout tools. The system prompt keeps only:
   what Stagehand is, how context works (screen only, look up the rest), "this/here" means the
   open screen, do only what was asked, ask when unclear. Target 150–250 words.
8. **Second viewer** is a tool (`check`) in the index. It runs when the person asks, or after
   every picture and take when a setting is on. Default off.
9. **Saved conversations** open and continue under the new prompt. A call to a tool that no longer
   exists is answered "no longer available".

10. **Timeline state** is the whole film, as the scene text is today: on the timeline the film is
    what is on screen.
11. **Read tools.** `see_film` gives the outline (film text, cast, shots one line each).
    `see_shot(n)` gives one shot in full. `look_at` shows pictures and clips. `see_scene` goes.

## Test

A fixed set of requests against a recorded node state, checking which tools are called. First
case: "make a still of a woman on a pier" on the pre-stage with a full timeline loaded must call
`make_picture` and nothing that touches a shot.
