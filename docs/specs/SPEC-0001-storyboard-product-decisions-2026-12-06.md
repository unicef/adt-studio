# SPEC-0001 Storyboard product decisions — 6 December 2026

Elias's decision supplied by Kemal on 6 December 2026 in the coordinator chat.
No public source-comment URL was supplied. The excerpt below is verbatim; it does
not record approval of the concrete storage/API amendment. See [SPEC-0001](SPEC-0001-per-section-staleness.md#1205-storyboard-amendment) for its interpretation and [INDEX](INDEX.md) for review status.

### Re-run scope and cache behaviour (#1205), after the Storyboard work

**B1. Approved.** An ordinary re-run regenerates only missing or out-of-date pages. A current page is left alone: no model call and no new version. Out of date means its content or its generation settings changed, not that a version number moved.

**B2. Approved as the fallback, with a limit.** The notice about a wider scope appears only when the user asked for less than what will run. A normal whole-stage run of Glossary, TOC or Packaging gets no new notice. Do the Storyboard rows first.

**B3. Approved, with no new button.** The existing section Re-render is the fresh attempt. It always makes a new model call, with empty or repeated instructions too, and later ordinary runs keep its result. On failure or cancel the previous output stays. No book-wide fresh run in this delivery.

**B4. Approved.** A re-render with typed instructions sets the badge (A2), so its result is kept on later runs, including after a settings change, until the user reverts or replaces it.

**B5. Approved.** It follows from B1. A kept page keeps its visual-review result, and running the stage again does not pay for another review. An unapproved review stays shown as it is today. No new label.

**B6. Approved in direction,** as its own amendment after the Storyboard work. Ordinary quiz, glossary and TOC updates reuse unchanged output. Manual and unknown items stay protected as SPEC-0002 already says.

**B7. Approved as a principle, with no new UI now.** Save never starts generation. Updates to captions, translations, speech and quizzes are explicit, and a Speech update never starts Translate. The existing "needs update" markers and each stage's own update action are the offer. No prompt after Save.

**B8. Approved, all three.** Rendering sections concurrently waits for a measurement. A retry's response is not stored under the original request's cache key. Reviewer sampling and stop rules stay as they are until measured.

**C1. Approved.** Saving a prompt and choosing what to re-render are separate steps, and cancelling the second leaves the prompt saved. The existing Save & Re-run button stays as it is. #1254 stays separate.

