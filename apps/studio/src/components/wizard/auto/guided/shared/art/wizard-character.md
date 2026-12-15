# ADT's characters

Each character's pictures live in `apps/studio/public/add-book/assistants/<id>/` (webp). They are gpt-image-2 edits on flat green, keyed out to transparent. No text, letters or numbers anywhere.

## Poses are a painting plus a live face

The poses (hello, reading, thinking, celebrating, the small avatar) are not pictures. Every character is its faceless hello painting (`assistants/<id>/hello-face.webp`), with a live SVG face drawn on top (`live/face.ts`); each pose is an expression. When hair or a hat sits over the face (only Emo's fringe today), `hello-front.webp` is that painting with the page cut out, drawn above the face, and the character sets `front: true`. Only the scenes with props below are pictures.

## Build

Every character shares one build: a chunky open hardcover book about as wide as it is tall, with big blank cream pages filling most of the front, and the hat sitting on the book's top edge. No visible legs: two short round feet (or tiny boots, sneakers, a short peg) tucked under the book. Two short arms with round mitten hands, one waving. Outfit details stay on the cover's lower part or border, so the page stays clear for the face. Classic, Scientist (id `nerdy`), Emo and Rocker are the reference. To fix a character's size, redraw its body; don't scale it, which only shrinks the face.

## Hello paintings

768 px canvas. Feet on y = 754, centred on the art's bounds. The cream page is about 300 to 330 px wide, and the whole character (hat tip to feet) about 490 to 550 px tall, so the live face uses s = 1.30 for everyone and the small round avatars share one zoom. The face anchor (`x`, `y`, `r` in `live/face.ts`) is the visible page's centre (8 px above it) and its tilt.

## Scenes

- `scan`: the character on the left, turned to the right, holding its prop out to the right. The ray is drawn in code and leaves from the prop's tip, so nothing is painted past the prop (no beam, notes, drops or sparkles). There is no other book or document in the picture.
- `step-read`: the character reading a plain open document beside it (grey text lines and one small picture, no icons or logos).
- `step-check`: the character next to a short checklist card with three rows, two ticked, pointing at the third.
- `step-create`: the character next to a tablet and a phone showing a finished colourful digital book.

One of each prop per picture: when the character holds it, nothing hangs from a strap.

Scenes are fitted to shared canvases so every character shows at the same size on the same baseline:

- Scans: 682×607, right-aligned with the prop's tip at the right edge, feet at about y 536. Body height (just under the hat brim down to the lowest foot pixel; for the skater, its shoes, with the wheels on the baseline) about 226 px.
- Steps: 1161×769, centred, feet at about y 660, body height about 300 px.

`tipY` in `assistants.ts` is the prop tip's height on the scan canvas. Re-measure it after any change to a scan.

## Picker colours

Each character's accent is in `CHARACTERS` (`assistants.ts`), with its name, look, vibe, greeting and scan ray. The picker mixes it 55% toward the text colour for the frame and the name plate, which keeps them at 3:1 or more in both themes. Check that again when adding a pale accent.
