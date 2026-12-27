# ADT's characters

Each character's pictures live in `apps/studio/public/add-book/assistants/<id>/` (webp). They are gpt-image-2 edits on flat green, keyed out to transparent. No text, letters or numbers anywhere.

## Before drawing or revising a character

Start the drawing brief with what the character is doing. Describe the pose, props and expression in each scene. Give the character a recognizable interest or activity. Check the first sketch with these questions before making the full set of images.

- **What makes the character recognizable?** For Sensei, consider how the title, clothing, beard and expression work together. Avoid exaggerated facial features or gestures that turn a cultural reference into a caricature.
- **Where does the humor come from?** For Pirate, build the joke around the treasure hunt. Keep the eye patch and peg leg consistent across poses and out of the punchline.
- **Does the action work in every pose?** For Hooper, show how the player sits in the sports wheelchair, reaches for the ball and handles the book. Preserve the chair’s proportions and wheel placement across the full-body scenes.

## Poses are a painting plus a live face

The hello, reading, thinking and celebration poses and the small avatar share a base painting (`assistants/<id>/hello-face.webp`), with a live SVG face drawn on top (`live/face.ts`); each pose is an expression. When hair or a hat sits over the face (only Emo's fringe today), `hello-front.webp` is that painting with the page cut out, drawn above the face, and the character sets `front: true`. Only the scenes with props below are pictures.

## Build

Every character shares one build: a chunky open hardcover book about as wide as it is tall, with big blank cream pages filling most of the front, and the hat sitting on the book's top edge. No visible legs: two short round feet (or tiny boots, sneakers, a short peg) tucked under the book. Two short arms with round mitten hands, one waving. Outfit details stay on the cover's lower part or border, so the page stays clear for the face. Classic, Scientist, Emo and Rocker are the reference. To fix a character's size, redraw its body; don't scale it, which only shrinks the face.

For a seated character, use the bottom of the wheels as the ground line wherever the measurements below refer to feet. Keep the face at the shared scale.

## Hello paintings

768 px canvas. Feet on y = 754, centred on the art's bounds. The cream page is about 300 to 330 px wide, and the whole character (hat tip to feet) about 490 to 550 px tall, so the live face uses s = 1.30 for everyone and the small round avatars share one zoom. The face anchor (`x`, `y`, `r` in `live/face.ts`) is the visible page's centre (8 px above it) and its tilt.

## Scenes

- `scan`: the character on the left, turned to the right, holding its prop out to the right. The ray is drawn in code and leaves from the prop's tip, so nothing is painted past the prop (no beam, notes, drops or sparkles). There is no other book or document in the picture.
- `step-read`: the character reading a plain open document beside it (grey text lines and one small picture, no icons or logos).
- `step-check`: the character next to a short checklist card with three rows, two ticked, pointing at the third.
- `step-create`: the character next to a tablet and a phone showing a finished colourful digital book.

One of each prop per picture: when the character holds it, nothing hangs from a strap.

Scenes are fitted to shared canvases so every character shows at the same size on the same baseline:

- Scans: 682×607, right-aligned with the prop's tip at the right edge, feet at about y 536. Body height (just under the hat brim down to the lowest foot pixel) about 226 px.
- Steps: 1161×769, centred, feet at about y 660, body height about 300 px.

`tipY` in `assistants.ts` is the prop tip's height on the scan canvas. Re-measure it after any change to a scan.

## Picker colours

Each character's accent is in `CHARACTERS` (`assistants.ts`), with its name, look, vibe, greeting and scan ray. The frame and name plate mix 55% accent with 45% foreground in Oklab. Check the selection frame and keyboard focus rings against adjacent colours for at least 3:1 contrast in both themes. Include the preview and Pause against the new character’s tint, and Surprise me during a draw. Verify the name remains readable and the selected tile remains identifiable in grayscale.

## Add a character

Use the current cast as examples of the rendering system. Product and design review determine which names and artwork ship. Keep the character's greeting in the picker. The character ID controls presentation and stays out of AI requests.

### 1. Prepare the artwork

Choose a stable lower-case ID. Create a matching folder under `apps/studio/public/add-book/assistants/` and export the transparent WebP files below using the dimensions above.

| File | What to check |
| --- | --- |
| `hello-face.webp` | Leave the page clear for the SVG. Check that the hat and feet fit the 768 × 768 canvas. |
| `hello-front.webp` (optional) | Preserve alignment with the base painting. Make the region through which the face should show transparent. |
| `scan.webp` | Measure the tip of the prop for the reading ray. |
| `step-read.webp`, `step-check.webp`, `step-create.webp` | Compare the character size and baseline across all three Upload illustrations. |

### 2. Register the ID and copy

1. Add the ID to `ASSISTANT_IDS` in [use-assistant-prefs.ts](../../../../../../hooks/use-assistant-prefs.ts). Its position determines roster order. A display-name change can keep the same ID. If an ID must change, map the earlier value in `RENAMED` and test the saved preference.
2. Add a matching entry to `CHARACTERS` in [assistants.ts](../assistants.ts). Follow Classic for the Lingui `msg` descriptors. Supply `label` for the name, `look` for the screen-reader description, `vibe` for the short caption, and `greeting` for the character's written introduction.
3. Set `accent` and the `scan` colors, glint and particle style. Calculate `tipY` by dividing the prop tip's distance from the top of the scan image by its full height. Check the ray origin in [Reading.tsx](../Reading.tsx).
4. Add localized search terms to the assistant entry in [searchIndex.ts](../../../../../app/screens/settings/searchIndex.ts). Check the [picker grid](../AssistantPicker/AssistantPicker.tsx) in both entry points. It currently has three columns and three rows. If the count changes, check available height, keyboard focus and tile labels before choosing the layout.

### 3. Align the SVG face

Add an entry under the same ID in `LIVE` in [face.ts](../live/face.ts). Start with the existing entry whose page angle and proportions best match your painting. Classic is a simple example.

- Measure in the original 768 × 768 painting, from the top left. Set `hello.top` to the hat tip's vertical position. The circular avatar uses it to keep the hat visible. A taller hat can reduce the shared zoom for every character, so inspect the other avatars too.
- Set `hello.x` and `hello.y` to the face anchor described above. Set `hello.r` to the page tilt in degrees. Positive values rotate clockwise. Keep the shared face scale.
- Set `eyes` to the three iris colors. Tune `hello.eye` for horizontal and vertical eye radii in face coordinates. Use `eyeRot`, `mouthDx`, `mouthDy` or `browDy` for small corrections. Test both an open mouth and a smile.
- Use `front: true` when the foreground image is present. See Emo for `hideEye` under a fringe, Pirate for `patch` and Sensei for moving facial hair. Check expressions for overlap before editing shared geometry.

### 4. Check how the face responds

[BuddyLayers.tsx](../live/BuddyLayers.tsx) places the SVG between the base painting and the optional foreground. Its `useFace` hook builds the face for the current ID and removes it from the animation loop on cleanup.

[LiveBuddy.tsx](../live/LiveBuddy.tsx) drives the picker. The greeting moves from arrival through talking to idle. Each revealed word advances the mouth pose. Pointer movement adjusts the gaze and clicking the preview triggers a short giggle. [StillBuddy.tsx](../live/StillBuddy.tsx) maps Add Book moods to expressions and crops the small chat head. Try thinking and celebrating as well as the initial expression.

[loop.ts](../live/loop.ts) advances faces while they move. A pose or the latest chat avatar may blink once within five seconds of appearing, a new message, a pose change or a control activation. The shared chat timer then stops. Typing, scrolling and pointer movement leave it stopped. Earlier chat avatars stay still while the latest one is present. Roster thumbnails disable blinking. System reduced motion and hidden documents suppress scheduled blinks. Reuse these handlers for new characters.

### 5. Translate and validate

From the repository root, run `pnpm --filter @adt/studio extract`. Translate the new entries in every supported catalog, including search terms. Then run:

```sh
pnpm --filter @adt/studio exec lingui compile --strict
pnpm typecheck
pnpm lint
pnpm exec vitest run apps/studio/src/hooks/use-assistant-prefs.test.ts apps/studio/src/components/wizard/auto/guided/shared/assistants.test.ts apps/studio/src/components/wizard/auto/guided/shared/AssistantPicker apps/studio/src/components/wizard/auto/guided/shared/live
```

- Check the 900 × 620 onboarding window and the 440 px tall Settings picker. A tenth tile creates an implicit fourth row in the current grid. Verify every row and focus ring is visible, including with long translated labels. Check keyboard selection, descriptions, greeting fit and contrast in both themes. Reload and confirm the saved choice.
- Try Surprise me, a manual choice during the draw, Pause during the greeting, and reduced motion. Check that the greeting is readable and the selection is stable after resuming.
- In Add Book, inspect the three Upload scenes, the reading ray and the small chat avatar. Check for missing assets, clipped hats, misplaced eyes and foreground seams. Confirm that changing characters preserves the same guidance.

### 6. Review representation before finalizing the lineup

Show product and design the picker preview, small avatar and all four illustrated scenes together. Include the live SVG expressions, especially the giggle. Check whether cropping, eye movement or a change of expression alters how the character comes across.

Have a reviewer familiar with each supported locale read the name, screen-reader description, caption and greeting alongside the artwork. Check for unintended changes in meaning, gender or tone. For Hooper, for example, check that the local name evokes basketball and that the greeting focuses on the game.

Record the artwork decision for each character and the wording decision for each locale in the implementation PR. Include who reviewed it, any requested changes and the result of checking the revisions. Resolve concerns before finalizing the lineup, as required by [SPEC-0032](../../../../../../../../../docs/specs/SPEC-0032-assistant-personality.md) AC-14.
