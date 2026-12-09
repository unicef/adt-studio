# Add Book wizard character

The images live in `apps/studio/public/add-book/` (served at `/add-book/<name>.png`).

Generated with OpenAI gpt-image-2.6-sunburst image edits from a reference picture of the character, transparent.

Character: The character from the reference image: a friendly open book with a cute face (big dark eyes, small smile, rosy cheeks), a blue wizard hat with a yellow star, small blue arms, holding a little wand with a yellow star. Keep the character exactly the same design, proportions and colours as the reference. 

Style: Soft 3D flat illustration, the same style as the reference. Palette: brand blue #2B7FFF, warm amber #F5B83D, white paper. Transparent background: no app-icon tile, no rounded square, no backdrop, no floor shadow plate. Subject centred with generous margins. No text, letters or numbers anywhere.

The poses (hello, reading, thinking, celebrating, the small avatar) are no longer pictures: every character, the wizard included, is drawn as its faceless hello painting (`assistants/<id>/hello-face.webp`, plus `hello-front.webp` when hair or a hat sits over the face) with a live SVG face on top (`live/face.ts`), and each pose is an expression. Only the scenes with props below are still pictures.

- `wizard-scan.png`: The character on the left third of the image, turned three-quarters to the right, looking to the right with a focused smile, holding its wand out to the right. From the wand tip a soft blue scanning beam (a widening cone of light with a few sparkles) shines to the right and reaches the right edge of the image, as if scanning pages placed to its right. Its own pages are NOT lit, and there is no other book or document in the image: the right part is only the beam on a transparent background.
- `step-read-wizard.png`: The character reading a plain open document lying beside it (grey text lines and one small picture, no icons, no logos, no red badge): a soft blue scanning light from its wand sweeps over the pages.
- `step-check-wizard.png`: The character next to a short checklist card with three rows: two rows ticked with blue checkmarks, the character pointing its wand at the third row.
- `step-create-wizard.png`: The character next to a tablet and a phone showing a finished colourful digital book (a picture of a house and tree, text lines, a round listen button), sparkles from its wand landing on the screens.

After generation, the scene pictures are fitted to shared canvases, so every character (the wizard and the rest of the cast) shows at the same size on the same baseline: the scans share one canvas in the reading card's box shape, with the prop's tip at the right edge (the wizard's own beam is cut at its wand tip, since the ray is drawn in code), and the three step pictures share another, centred. The feet (the wizard's book bottom) sit on the same line in each canvas. `tipY` in `assistants.ts` follows the scan canvas.

Size rule (body height): body height is the top edge of the book's cover or frame, just under the hat brim (not the hat tip), down to the lowest foot pixel (the wizard's book bottom; for the skater on its board, its shoes, with the board's wheels on the baseline). The first four (wizard, nerdy, emo, rocker) are the reference and are not rescaled. The newer four (singer, skater, painter, pirate) stand on legs, so with the same face size they looked 30 to 60% bigger: each of their scan and step pictures is scaled down, as a whole scene (the character with its props and effects, so nothing comes apart), until its body height matches the first four's average body height in that picture type (about 226 px on the 682×607 scan canvas, about 300 px on the 1161×769 step canvas). Pictures already at or under it stay at their size (the skater's step-check). Scans stay right-aligned with the prop's tip at the right edge, steps stay centred, and every character's feet sit on the first four's baseline (about y 536 on the scan canvas, y 660 on the step canvas). Re-measure `tipY` after any change to a scan.

No painted trail past the prop in a scan: the rocker's notes and swooshes and the singer's notes and sparkles were erased, like the wizard's beam, so the code-drawn ray leaves straight from the guitar head and from the singer's raised hand (its microphone is held in front of its body, so a ray from it would run behind the character).
