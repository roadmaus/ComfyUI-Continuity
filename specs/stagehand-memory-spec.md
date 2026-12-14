# Stagehand: memory

Status: agreed 2026-12-14, implemented 2026-12-14.

## Problem

- Stagehand forgets everything between conversations. Preferences ("16:9 unless I say otherwise",
  "muted colour on Krea 2") have to be repeated every time.
- Mistakes the person corrects come back in the next conversation. Today the only fix is editing
  a shipped skill card (`prompts/stagehand/skills/<family>/light.md`) by hand, which is the same
  for every user.

## Decisions

1. **Saves without asking, with undo.** The model saves entries on its own. Each save shows
   in the chat with Undo and Edit. Nothing is saved without the person seeing it.
2. **Two scopes.** `general` (everywhere) and `family:<id>` (only when that family is on screen,
   id as in the registry: `h3`, `krea2`, `ltx25`, ...). No per-film scope: facts about one
   piece belong in the piece.
3. **One file per machine user**, in ComfyUI's `user/`, never in the repo.
4. **Fixed per conversation.** The block put into the prompt is taken when a conversation starts
   and does not change during it. This keeps the start of every request the same, so server
   prompt caches keep working.
5. **Size cap.** Injected memory is capped (see Limits). When full, `remember` is refused and the
   model has to merge or remove entries first.
6. **Refusable.** The write tools form a new permission group, `memory`, with its own chip.
   The person can also switch memory off entirely in the Memory panel.

## Storage

File: `<user dir>/continuity/stagehand/memory.json` (beside the conversation log, `log_root()`).

```json
{
  "version": 1,
  "enabled": true,
  "entries": [
    {
      "id": "m-3f9a2c",
      "text": "Frame is 16:9 unless the person says otherwise.",
      "scope": "general",
      "created": "2026-12-14T10:02:11Z",
      "changed": "2026-12-14T10:02:11Z",
      "session": "a1b2c3d4"
    },
    {
      "id": "m-71be04",
      "text": "MOSS-Image: naming every limb gave extra limbs. Name the pose and camera angle instead.",
      "scope": "family:moss",
      "created": "...",
      "changed": "...",
      "session": "..."
    }
  ]
}
```

- `id`: `m-` plus 6 hex characters, random, unique in the file.
- `text`: one line, at most 300 characters, no newlines.
- `scope`: `general` or `family:<id>`, where `<id>` is a registered family (checked against
  `registry`, so no free-form scopes). Ids match the skill folders: `h3`, `h3image`, `krea2`,
  `moss`, `ltx25`, `qwen21`, ...
- `session`: the conversation that saved it, for the panel's "from conversation" link. May be
  empty for entries the person wrote in the panel.
- Writes go through a module lock and an atomic replace (write temp file, `os.replace`).
- A missing or unreadable file is treated as empty. An unreadable file is renamed to
  `memory.json.bad` before a new one is written, never overwritten.

## Server

New module `creator/stagehand_memory.py`. No ComfyUI at module scope; root folder is a parameter
so `tests/test_stagehand_memory.py` runs on a temp folder.

Functions:

- `load(root) -> dict`
- `entries(root) -> list`
- `add(text, scope, session, root) -> entry` (raises `ValueError` with a sentence for the model:
  empty text, too long, unknown scope, full, duplicate)
- `change(id, text, root) -> entry`
- `remove(id, root) -> entry` (returns the removed entry so Undo can put it back)
- `restore(entry, root)` (puts back a removed entry with its original id and dates)
- `set_enabled(on, root)`
- `block(entries, family) -> str`: the text that goes into the prompt, "" when there is nothing
  to say or memory is off.
- `size(entries, family) -> int`: estimated tokens of `block`, chars / 4.

Duplicate check: case- and whitespace-insensitive exact match within the same scope. No fuzzy
matching in v1.

### Prompt

`stagehand.prompt(family)` becomes `prompt(family, memory=None)`. Order:

1. `stagehand.txt`
2. the family card (as today)
3. the memory block

Block format:

```
What you know about this person, from earlier conversations. Follow it unless they say otherwise
now. Ids are for change_memory and forget_memory.

General:
- [m-3f9a2c] Frame is 16:9 unless the person says otherwise.

Krea 2:
- [m-8c1d55] Wants film grain and muted colour.
```

Family heading uses the family's display name from the registry.

### Snapshot per conversation

- `_Session` gets a `memory` field: the list of entries, taken on the session's first exchange.
- Every later exchange in that session builds the block from the snapshot, filtered by the family
  on screen at that exchange. A family switch mid-conversation therefore shows that family's
  entries (the card changes at that point anyway).
- After a server restart, the snapshot is taken again on the next exchange. Acceptable.
- Entries saved, changed or removed during a conversation do not reach the system prompt until the
  next conversation. The model knows about its own changes from the tool results; the person's
  Undo and panel edits reach it through the next-message notice (see Frontend).
- The fenced path (`fenced_system`) uses the same `front`, so it gets memory with no extra work.
- The log already writes the system text when it changes (`write_log("tools", ... system=front)`),
  so what memory a conversation ran with is recorded.

### Routes

In `creator/routes/stagehand.py`, all through `_off_loop`:

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/continuity/stagehand/memory` | | `{enabled, entries, used, cap, families: [{id, label}]}` |
| POST | `/continuity/stagehand/memory/add` | `{text, scope, session}` | `{entry}` or `{error}` 400 |
| POST | `/continuity/stagehand/memory/change` | `{id, text, agent?}` | `{entry, was}` or `{error}` |
| POST | `/continuity/stagehand/memory/forget` | `{id, agent?}` | `{entry}` (removed) or `{error}` |
| POST | `/continuity/stagehand/memory/restore` | `{entry}` | `{entry}` or `{error}` |
| POST | `/continuity/stagehand/memory/enabled` | `{on}` | `{enabled}` |

`agent: true` marks a call from the model's tools. While memory is off, `add` is always refused,
and `change`/`forget` are refused only for the model; the panel can still edit and delete.

## Tools

Defined in `web/creator/stagehand.js`, calling the routes above.

- `remember(text, scope)`: save one entry. `scope` is `"general"` or a family id.
  Returns `Remembered [m-xxxxxx] (<scope>): <text>` plus a line saying it counts from the next
  conversation.
- `change_memory(id, text)`: rewrite an entry, used to correct or merge.
- `forget_memory(id)`: remove an entry.

All three:

- go in a new group in `GROUPS`: `memory: ["remember", "change_memory", "forget_memory"]`,
  `GROUP_WORDS.memory = "memory"`. `test-stagehand-tools.cjs` then covers them.
- are in `CORE`: always sent, never loaded with `load_tools`. A correction is the moment to
  save, and merging or removing entries is needed whenever memory is full.
- are not offered at all (not sent, not named in the index) when memory is switched off in the
  panel or the Memory chip is off, the way `ask_render` is with the Render chip off. The window
  reads the switch when the first conversation is made and whenever the panel reads the list, and
  says `memory: false` in `allowed()` for either. A call made anyway is refused with a sentence.

### When to save (in `remember`'s description, not the system prompt)

Save when:

- the person corrects something and the correction should hold beyond this piece
  ("no, I always want ...", "stop doing ...");
- the person states a lasting preference about how things are rendered, framed, written or
  replied to;
- the same problem has come back (the person points it out again, or `check` reports it again)
  and something fixed it. Save what fixed it, scoped to the family.

Do not save:

- facts about the current film, shot or cast (they are in the piece);
- one-off requests ("make this one darker");
- guesses about what the person might like;
- anything already in the memory block or the family card.

Write each entry as one instruction in plain words, with the reason when it is not obvious.
Use the family scope for anything about one model's prompting or look. After saving, mention it in
one short clause in the reply.

When `remember` is refused as full: merge related entries with `change_memory`, remove stale ones
with `forget_memory`, then save. If unsure what to drop, ask with `ask_person`.

### System prompt

Nothing added to `stagehand.txt`. The memory block's lead line says what it is, and `remember`'s
description says when to save. A sentence in the prompt would still name `remember` when memory
is off and the tool is not there.

## Frontend

### In the chat

- A `remember` / `change_memory` / `forget_memory` result renders as a one-line row:
  "Remembered: <text>" / "Changed memory: <text>" / "Forgot: <text>", with **Undo** and **Edit**.
- Undo on remember calls `forget`; on forget calls `restore`; on change calls `change` with the old
  text (kept in the row). Edit opens the text inline and calls `change`.
- Undo and Edit queue a notice for the next message, through `windowState()` (the path that
  already carries "a render card was pressed" and "a group was refused"):
  "The person undid a memory: <text>." / "The person changed a memory to: <text>."
  The model should not save it again.
- Reopened conversations show the rows, but Undo is disabled if the entry has since changed or
  gone (checked against the current list).

### Memory panel

In the Stagehand window (`web/creator/stagehandwindow.js`), opened by a star button in the header.
It slides over the log in the same frame as the conversation list; opening one closes the other:

- Switch: memory on/off.
- Size meter: used / cap.
- Entries grouped by scope (General, then families by display name), each with edit, delete, and a
  link to the conversation that saved it.
- "Add" for the person to write an entry by hand.
- Changes here also queue the next-message notice if a conversation is open.

Styles in a new `web/creator/styles/memory.js` (one owner per class, `test_css_owners.py`).
No locale entries: the rest of the Stagehand window is not translated yet either.

## Limits

- Cap: 1,500 estimated tokens for the injected block (general + the active family). Checked in
  `add` against the general entries plus the entries of the scope being added to.
- Entry text: 300 characters.
- First guesses; adjust after testing on the 27B floor.

## Out of scope for v1

- Automatic review pass at the end of a conversation.
- Search over past conversations.
- Fuzzy duplicate detection.
- Promoting entries into shipped skill cards (done by hand by the developer when an entry proves
  general).
- Per-film scope.

## Tests

- `tests/test_stagehand_memory.py` (pure Python): add / change / remove / restore, id uniqueness,
  scope validation against a fake registry, cap refusal, duplicate refusal, corrupt file moved to
  `.bad`, `block` output for general only, family only, both, none, memory off.
- `tests/test_stagehand.py`: the system text has the block after the card; a second exchange in
  the same session uses the snapshot even after the file changed; the fenced path gets it too.
- `tests/test_stagehand_route.py`: each route, error codes, `agent` refused while off.
- `test-stagehand-tools.cjs`: the three tools sit in `memory` and in `CORE`; with memory off they
  are neither sent nor in the index; each writes
  with `agent: true`; a refusal comes back as the server's sentence.
- `test-stagehand-window.cjs`: a remember call draws a row with Edit and Undo; Undo removes the
  entry and the next message tells the model; the panel adds under a family and deletes; switched
  off in the panel, the next message is sent without the memory tools.
- Behaviour set (as in the lean-context spec), checking tool calls:
  1. "No, I always want 16:9" after a 1:1 picture → `remember` with scope `general`.
  2. "Make this one darker" → no `remember`.
  3. Second conversation with the 16:9 entry, "make a picture of a pier" → 16:9 without being told.
  4. Memory group refused, correction given → model says it would have saved it.

## Docs

- `docs/tools.md`: Memory section (what is saved, where the file is, panel, switching off).
- `CHANGELOG.md` under Unreleased.
