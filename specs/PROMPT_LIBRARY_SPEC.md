# Continuity: Prompt Library (high-level spec)

Status: draft, for Claude Code to plan from
Scope: what the feature should do, not how Stagehand works inside. Stagehand on the local branch is well ahead of the remote one, so map everything below onto its real tool system and conventions instead of copying any structure from this file.

---

## 1. What it is

A visual library of reusable prompt fragments (outfits, poses, expressions, camera setups, lighting, locations and styles). Each entry is a short, natural-language phrase plus a preview image generated from that phrase.

It does three jobs:

1. **Browse and click.** The user browses entries by category, sees what each one looks like, and adds them to the current shot or still.
2. **Stagehand memory.** Stagehand searches the library before it writes a fragment. If a good entry exists, it uses it. If not, it writes a new one, renders a preview and saves it. The library grows as the user works.
3. **Reference images.** A preview on a white background is a clean reference image (an outfit with no person in it, say), so it can go straight into ref-image models.

It is **not** a 3,500-phrase dump. We ship a small, hand-written seed of 3–4 entries per category. The rest comes from the user and Stagehand.

---

## 2. Categories

| Category | What an entry holds | Preview treatment |
|---|---|---|
| Clothing | One full outfit or one garment/accessory | Ghost mannequin / flat lay, isolated on white |
| Pose | Body position and orientation | Neutral reference figure in plain black fitted clothes, on white |
| Expression | Face and head only | Head-and-shoulders of the neutral reference figure, on white |
| Camera | Shot size, angle, lens feel | Neutral reference figure framed with that camera, on white |
| Lighting | Light setup and mood | Neutral reference figure lit that way, on a mid-grey sweep (white would wash out most lighting) |
| Location | A place, no people | Empty environment plate. White doesn't work for a location. |
| Style | A rendering look (medium, palette, grain, line quality) | One fixed reference scene (figure + simple setting) rendered in that style |

Categories are data, not code. The seven above are the built-in set; the user and Stagehand can add their own (see 2a).

### 2a. Custom categories

The user and Stagehand can create completely new categories (Vehicles, Props, Hair, Creatures, Weapons, Food, whatever the work needs).

A category definition holds:

- `id`, `label`, short `description` (what belongs in it, so Stagehand files entries correctly)
- `preview_preset`: one of a small fixed set, so new categories still render consistent previews:
  - **object on white**: the item alone, isolated on seamless white (props, vehicles, food)
  - **reference figure on white**: the neutral figure wearing or doing it (hair, makeup, accessories)
  - **head and shoulders on white**: face-level detail (hair, makeup, masks)
  - **empty plate**: an environment with no people (interiors, weather, times of day)
  - **reference scene**: the fixed scene with the entry applied (looks, colour grades, effects)
- optional `preview_hint`: extra framing words added to the preset ("three-quarter front view")
- `attach_mode`: `multi` (any number of chips per shot, the default) or `single` (one per shot, replacing the last, like Style)
- `origin`: `builtin | user | stagehand`

Rules:

- **Check first.** Before creating a category, Stagehand lists existing ones and only creates a new one when the request fits none. "Hats" goes into Clothing, not a new Hats category. "Spaceships" with no matching category gets one.
- A new category starts empty, and Stagehand fills it with the entry that prompted it. It doesn't pre-fill a category with examples nobody asked for.
- Custom categories follow the save setting (`auto-save | ask | never`), like entries.
- The user can rename, change the preset, merge two categories (entries move over) or delete a category (entries move to a chosen category or are deleted, after a confirm).
- Built-in categories can't be deleted, and Style can't be duplicated.
- A category's entries re-render when its preset changes, keeping old previews until the new ones succeed.


### Styles: the library replaces the Styles tab

Continuity already has a styles system with its own tab(s). **The Library takes their place**: the Styles tab is removed and the Library opens in that spot. Styles become one category of the library.

- **Existing styles appear in the Style category unchanged**, as built-in entries. No copies, no re-seeding.
- **New styles, from the user or from Stagehand, are created in the library** like any other entry.
- **Storage stays where it is:** the Style category reads and writes the existing styles store, so no data migration is needed. Anything that used to read the selected style from the Styles tab now gets it from the shot's attached Style entry.
- A style entry carries whatever the existing styles system needs (a prompt, a LoRA or model reference, strength, whatever it already uses) plus the library fields: preview, origin, tags, pinned, uses.
- Existing built-in styles get a library preview (reference scene) generated on first view or with a "render all style previews" action.
- Style text is the one place style words belong. All other categories stay free of style words, so a fragment works in any style.

---

## 3. Entry

Conceptual fields. Storage format is up to the implementation.

- `id`: stable, slug-like
- `category`: one of the categories above
- `title`: short human label ("Double-breasted wool coat")
- `prompt`: the fragment itself, written as natural language and detailed enough to stand alone. Model-agnostic: no weights, no tag syntax, no family-specific tokens. For styles, see 2.
- `tags`: free tags for search and filter chips (winter, formal, dynamic…)
- `subject`: optional, `any | female | male`. Only needed for clothing and pose, where the preview figure matters. Drives the Female/Male view toggle.
- `preview`: image path plus render metadata (model family, model, seed, preview template version, date)
- `origin`: `builtin | user | stagehand`
- `pinned`: bool. Pinned entries rank first for both the user and Stagehand.
- `uses`: counter, for sorting and so Stagehand prefers proven entries

---

## 4. Preview generation

- **Per-category preview templates** wrap the entry prompt: entry prompt + fixed framing + background + fixed reference subject. They live in config, are versioned, and are the reason previews look like one consistent set.
- **Fixed seed and fixed reference figure** per category, so the only thing that changes between two pose previews is the pose. For styles, the reference scene and seed are fixed, so previews compare style against style.
- **Preview model** is a setting. It defaults to the pre-stage's image family, and to the fastest one installed where there is no pre-stage or its model is not set up. The user can pick any other family, which then stays. A style tied to a specific model or LoRA renders its preview with that model.
- **Re-render** for one entry or for a whole category, e.g. after changing the preview model or bumping a template version. The old preview is kept until the new one succeeds.
- Previews render in the existing queue, never blocking the UI. A new entry is usable at once and shows a "rendering" state until its preview lands.

---

## 5. Stagehand integration

The capabilities Stagehand needs. Expose them in whatever form its tool system already uses:

- **search**(text, category?, subject?) → ranked entries (title, prompt, tags, preview available yes/no), styles included
- **get**(id) → full entry
- **create**(category, title, prompt, tags, subject?) → saves the entry and queues its preview. For `style`, this writes to the styles store (see 2).
- **render_preview**(id) → (re)queues a preview
- **list_categories**() → every category with label, description, preset, attach mode, entry count
- **create_category**(label, description, preview_preset, preview_hint?, attach_mode?) → saves the category (respecting the save setting)
- **attach**(id, target) → adds the entry to the current shot/still prompt or, where the active family supports it, as a reference image. Attaching a style sets it as the shot's style in the existing styles flow.

Behaviour:

1. **Library first.** When a request maps to a category ("put her in a trench coat", "low angle", "make it golden hour", "make it look like old 16mm"), Stagehand searches first and uses a good match instead of writing a new phrase.
2. **Write when missing.** With no good match, Stagehand writes a new fragment to the same standard as the built-ins (detailed, standalone), calls create, and uses it straight away. This includes new styles.
3. **Save a look.** When the user likes a result, Stagehand can save its look as a new style on request ("save this look as a style"), writing the style description from what it composed.
4. **Save by default**, with a setting: `auto-save | ask | never`. Entries Stagehand creates get `origin: stagehand` and show a small marker, so the user can review, rename, pin or delete them.
5. **Explicit requests win.** "Use my 'rain-soaked alley' location" → get by name. "Write a new one, don't reuse" → skip search.
6. **Library vs. family skill files.** The library holds the canonical fragment. When Stagehand composes the final prompt for a model family, it adapts and merges fragments using that family's skill file (H3's sound and motion detail, for example). It never writes family-specific syntax back into the library entry.
7. **New categories when nothing fits.** If a request belongs to no existing category, Stagehand creates one (2a), picks the preset that fits, then creates the entry in it.
8. **No near-duplicates.** Before create, Stagehand checks search results. If a close match exists, it uses or refines that entry instead of adding a second one. The same goes for categories. For styles, it never re-creates an existing built-in style.

---

## 6. UI (high level; see the design doc)

- **Placement:** the Library replaces the Styles tab, in the same place, in every view that had one (reel, director bench, stills). It is not a separate workspace tool or a top-level tab. Same window, more categories.
- Category list (Style included), tag chips, search, a Female/Male toggle where relevant, and a grid of preview cards with titles.
- Clicking a card attaches it to the active shot. Style keeps today's behaviour: one active style per shot, so picking another style replaces it. Other categories add removable chips. A secondary action, where supported, adds an entry as a reference image.
- An **entry editor** with title, prompt, tags, subject, preview and its metadata, plus re-render, duplicate and delete. For styles it also shows the existing styles system's own fields. Built-in styles open read-only with "Duplicate to edit".
- Stagehand's chat shows library hits as inline cards ("Used: Double-breasted wool coat") and new entries as cards with a rendering state. It also offers "Save this look as a style".
- Custom categories appear in the category list with an origin marker, plus a "+ New category" button (label, description, preset, attach mode).
- Origin markers: built-in, mine, Stagehand.

---

## 7. Storage

- Built-in seed entries and their previews ship with the package. They are read-only, but a user can duplicate one to edit it.
- User and Stagehand entries live in the user data folder, never inside the package, so updates never wipe them.
- **Styles are the exception:** they stay in the existing styles store, built-in and user alike. The library only stores their preview and library fields alongside, keyed by the style's id.
- Custom category definitions live in the user data folder next to the entries.
- **Export/import** of a category or a selection as a pack (category definition + entries + previews in one archive). Style packs round-trip through the styles store.

---

## 8. Seed content

3–4 entries per category, all original and written by us. Each must pass these checks: reads as natural language, stands alone, detailed, no style words outside the Style category, and the preview template can render it on its background.

Seed list (titles only; prompts get written during implementation):

- **Clothing:** double-breasted wool coat with relaxed trousers · denim jacket over white tee with chinos · ribbed knit dress with knee-high boots · utility work jacket with cargo trousers
- **Pose:** walking mid-stride · sitting cross-legged on the floor · leaping, both feet off the ground · leaning against a wall, arms crossed
- **Expression:** quiet half-smile · startled, eyes wide · tearful, trying not to cry · deep concentration
- **Camera:** extreme close-up on the eyes · low-angle hero shot · high overhead top-down · over-the-shoulder medium shot
- **Lighting:** golden hour backlight · hard single key from the side · neon mixed colours at night · soft overcast daylight
- **Location:** rain-soaked city alley at night · sunlit empty forest clearing · brutalist concrete stairwell · small cluttered workshop
- **Style:** no new seeds. The existing styles are the built-in set.

---

## 9. Non-goals

- No duplicating or re-seeding the existing built-in styles
- No second styles store; the library writes styles into the existing one
- No separate Styles tab next to the Library, and no Library as its own workspace tool
- No mass phrase import or scraped libraries; every seed entry is original
- No rig or pose system. Poses are prompt plus preview, consistent with the 3D bench decision.
- No marketplace or sharing service in v1 (export/import covers it)
- No family-specific prompt variants stored per entry

---

## 10. Open questions

1. Should preview generation use the active family's skill file (better previews) or a fixed minimal template (more consistent, cheaper)?
2. Does an attached library chip stay a live link to the entry, so editing the entry updates every shot using it, or is it pasted text? Suggested: live link with "detach" available.
3. Should the 3D director bench be able to drop a pose or camera entry onto a block or camera as a hint?
4. What threshold counts as a "good match" for Stagehand: plain search rank, or a quick LLM judgement over the top 5?
5. With `auto-save` on, should Stagehand entries go into a review inbox before they count as part of the library?
6. Should several styles per shot be allowed now that styles are library entries, or does it stay one active style? Suggested: keep one.
7. Should Stagehand be allowed to create categories with `auto-save` on, or should a new category always ask first, even when entries auto-save? Suggested: always ask for categories.
8. Are five preview presets enough, or should a custom category be able to define its own reference subject?
9. Can a Stagehand-written style include a LoRA or model reference, or only text? Suggested: text only, unless the user picks a LoRA.
