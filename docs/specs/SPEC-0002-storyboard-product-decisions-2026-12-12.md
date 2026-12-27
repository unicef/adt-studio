# Storyboard product decisions of 2026-12-12

Elias's decisions on the open product sign-off questions for the
[#1204 Storyboard rerun amendment](SPEC-0002-manual-edit-preservation.md#storyboard-rerun-amendment--draft-2026-12-06):
how the protection of old and edited pages appears in Studio, what happens to
old pages left blank by a merge, the wording, and the release. They were given in
Elias's working session on 12 December 2026, after a run of the PR #1312 build on
an existing book. Sentences in quotation marks are Elias's own words. The decisions and scenario
table below reproduce his supplied record; the opening coherence note and labelled
incorporation note are editorial reconciliation, not additional product quotations.

Decisions 1–5 change placement and action feedback; decision 6 changes when
Settings confirmation occurs. Decision 7 changes effective legacy-blank work/protection
eligibility without rewriting historical provenance or versioned storage.
Decision 8 settles the wording and decision 9 the release.
Where this record differs from the
[6 December record](SPEC-0002-storyboard-product-decisions-2026-12-06.md), this
record governs. With it, every product question raised on the amendment has an
answer. This supplied record was not itself a GitHub approval; the subsequent
21 December confirmation and product sign-off are recorded below.

## What prompted the changes

Observed on PR #1312 at `9a6fad58c`, on a 54-page book made before edits were
tracked, in a 1440 px window:

- Every page showed three additions in the Storyboard top bar: a
  “Legacy · protected” pill, a disabled “Revert manual edits” button and the
  sentence “No earlier AI-generated version is available for this page.” The top
  bar was 110 px tall, with its controls on more than one line. With the three
  additions removed from the same page it is 40 px.
- Re-run opened the dialog with all 54 page numbers written out, one unticked
  box and “No pages will be regenerated with these choices.” The Re-run button
  stayed available. Clicking it ran Storyboard for 0 pages and showed no message.
- Save & Re-run after a settings change opened no dialog. It saved the settings,
  ran Storyboard for 0 pages and showed no message.

## Decisions

### 1. Nothing from this work goes in the Storyboard top bar

This is a hard rule, not a preference. No pill, no badge, no button and no
sentence from this amendment is placed in the Storyboard top bar, on any page.
The top bar gains no element, and it must never wrap onto a second line because
of this work.

> “The top bar doesn't have space for Legacy - protected. […] It's already too
> cluttered and the buttons are going on to a new line”

Elias rejected both the “Legacy · protected” pill and an “Edited manually” pill
in the top bar in the strongest terms. Of the second he said: “Make it float or
put it somewhere calmer but definitely not there.” Status belongs on the page's
thumbnail, inside an existing menu, or in the dialog of the action it affects.

### 2. Old pages show nothing

A page made before edits were tracked stays protected exactly as decided on
6 December: a re-run keeps it unless the user ticks “Also regenerate pages made
before edits were tracked”. In the interface it shows nothing: no badge, no
marker, no Revert control, no message. An existing book looks the way it did
before this work.

The user is told only when it matters:

- in the Re-run dialog, which lists those pages and offers the box;
- in the section Re-render box, which already says “This page may have manual
  edits. Only this section will be replaced. The current version stays in
  history.”

> “just let the user know when it matters”

Replaces, in the 6 December record: “Old pages show the existing
"Legacy · protected" label.”

### 3. Edited pages: a marker on the thumbnail

A page edited by hand shows a small round marker on its thumbnail in the page
list, in the style of the existing marker for activity pages, with the tooltip
“Edited manually”. The wording from 6 December stays. The pill does not.

Replaces, in the 6 December record, the placement implied by “There is one
badge, the existing "Edited manually", from the same component Sectioning, TOC
and Quizzes use.” Everything that sets, keeps or removes the status in A2 is
unchanged.

### 4. Revert moves into the version menu

Revert is an action inside the existing version menu, the “v3” button that is
already in the top bar:

- each version in the list is labelled “edited” or “generated”;
- one action, “Revert to last generated version”, restores the newest earlier
  generated version, with the existing confirmation;
- where no generated version exists, as on every old page, the action is simply
  not there. Nothing is shown in its place.

Replaces, in the 6 December record: “Add Sectioning's "Revert manual edits"
button to Storyboard” and “Where no generated version exists, as on old pages,
the button is unavailable with the message Sectioning already uses.” What Revert
restores, and what happens to the edited version, are unchanged.

### 5. The Re-run dialog says what to do next

- Pages are written as ranges: “1–54”, not fifty-four numbers.
- Under “No pages will be regenerated with these choices.” the dialog adds
  “Tick a box above to regenerate those pages.”
- While nothing would be regenerated, the Re-run button is unavailable. A run
  that does nothing can no longer be started.

### 6. Save & Re-run behaves exactly like Re-run

> “Save and re-run should inform the user what's about to happen.”

If every page will be regenerated, Save & Re-run saves and runs with no dialog,
as today. If any page would be kept, the same Re-run dialog opens first. Cancel
saves nothing and runs nothing, and the unsaved settings stay on screen.

Replaces, in the 6 December reply (C1): “The existing Save & Re-run button stays
as it is.” The rest of C1 is unchanged: a plain Save followed later by a section
Re-render are separate steps, and cancelling the Re-render leaves the prompt
saved.

**Follow-up of 13 December: plain Save on every Storyboard Settings tab.**
[Kemal pointed out](https://github.com/unicef/adt-studio/pull/1310#issuecomment-7662322709)
that the General and rendering-template tabs offer only Save & Re-run, so on an
old book a changed setting could not be kept without regenerating every page.
He recommended showing the existing plain Save on every Storyboard Settings
tab, and letting Save & leave save without a run when the confirmation would
be needed. Elias approved on 13 December:

> “I approve and agree with the button to just save settings without running.”

- Plain Save is on every Storyboard Settings tab. It saves and runs nothing.
- Leaving with unsaved changes and choosing to save does the same when a run
  would need the dialog. That button reads “Save & leave”, never
  “Save & Re-run”.
- Nothing is added to the Storyboard top bar: the button is in the existing
  save bar in Settings.

### 7. Old blank pages are not protected

On 6 December Elias decided: “A page left empty by a merge is not protected. The
next run fills it.” The amendment applied that only to merges made after the
update, because an older blank page cannot be proven to come from a merge; such
a page stayed blank until the user ticked the box that regenerates every old
page. Elias decided the 6 December rule holds for old books too:

- An old page with no rendered content at all is not protected. The next run
  fills it. There is nothing on it to lose, and the blank version stays in
  version history.
- **A pruned page is never regenerated.** Elias asked this before agreeing.
  Pruning is stored in Sectioning, and the renderer skips pruned content before
  any model call. So an old blank page is filled only when it has content to
  render. A page whose content is all pruned is left exactly as it is: not
  listed in the dialog, not counted as work, no new version.
- A page blanked by hand after the update is an edited page and stays kept.

Accepted cost: a page that someone deliberately blanked before the update, and
whose content is not pruned, is rendered again by the next run.

Replaces, in the amendment: the “Compatibility limit” paragraph and the part of
SB-AC-9 that kept untracked empty rendering protected.

### 8. Wording

Elias did not review the auxiliary wording line by line. He accepted it on one
condition: nothing in it blocks the user or creates a UX problem. On that basis
the wording table is accepted with five plain-language changes:

| Was | Now |
|---|---|
| “The sections will be combined locally. When a provider is available, use Re-render on the combined section.” | “The sections will be combined but not re-rendered. Once an AI provider is set up, use Re-render on the combined section.” |
| “This page uses fixed layout. To replace it, review the full-page choices in the Storyboard re-run dialog. …” | “This page uses fixed layout. To replace it, re-run Storyboard and choose to regenerate this page. …” |
| “This restores the newest earlier generated Storyboard version of this page. …” | “This restores the last generated version of this page. …” |
| “Switching layout rebuilds every page in this book's active page range. All pages are replaced only after the complete rebuild succeeds.” | “Switching layout rebuilds every page in this book's page range. The pages are replaced only when the whole rebuild succeeds.” |
| “This page has no rendering …” (two lines) and “Both pages lose their rendering. …” | “This page is empty …” and “Both pages will be emptied. …” |

New strings must be translated in every supported locale. `develop` now has
six, including Ukrainian; the amendment listed five.

### 9. Release

#1312 and #1313 reach users in the same release. The merge order stays as
agreed (#1310, #1312, #1309, #1313). No beta is cut from `develop` between
#1312 and #1313: pages generated in that gap would carry no record of their
inputs and would each be regenerated once by the first run after #1313.

## What the user sees, by book

The same table applies to Re-run and to Save & Re-run.

| Your book | What you see when you click either button | What gets regenerated |
|---|---|---|
| New book, nothing edited by hand | No dialog. It runs. | Every page, as today |
| New book, pages 3 and 7 edited by hand | Dialog: “Pages edited manually: 3, 7”, box unticked | Unticked: every page except 3 and 7. Ticked: every page, and the edits go to version history |
| Old book, made before this update | Dialog: “Pages made before edits were tracked: 1–54”, box unticked. Re-run is greyed out until you tick it | Ticked: every page. After that it behaves like a new book |
| Old book, page 3 edited by hand after the update | Dialog with both groups, two boxes | Only the groups you tick |
| Any book, switching between fixed and reflowable layout | Dialog with no boxes: every page will be rebuilt, and it lists the edited pages | Every page |

Only the third row was run (see above, before these changes). The other rows
describe the contract in the amendment and have not been run.

## Effect on the other documents and PRs

- **This amendment (#1310)** is updated in the same change: the summary under
  its opening paragraph, the decision ledger, the wording table, the
  existing-book, Revert, Settings and legacy-blank paragraphs, SB-AC-1, 3, 4,
  5, 6.7, 7, 9, 10.5, 10.6 and 12, the test matrix, the slices and the release
  paragraph. No acceptance-criterion ID was added, removed or renumbered.
- **SPEC-0001 amendment (#1309)** repeats three rules that now differ and needs
  the matching edit: its `AuthorshipBadge` row naming “Legacy · protected”; the
  zero-work sentence reused “without changing copy or button behavior”; and its
  C1 row, Settings row and AC-27c saying same-layout Save & Re-run keeps
  save-then-queue without a dialog.
- **Implementation (#1312, #1313)** needs the matching Studio changes. Two
  changes are outside Studio: the version list must carry each version's
  classification, so the menu can label it; and the work plan must treat an old
  blank page as missing work only when the page has content to render.

## Incorporation note — updated 21 December 2026

This record was supplied by Elias in [#1371](https://github.com/unicef/adt-studio/pull/1371),
first at `151c8d69539b9d72be0b8df7256067f9ce7b48be` and then with the 13 December
follow-up at `1ff2982a63d84ddc77ce41d6c47cd642703bae4a`. Both commits’ product intent
is incorporated with permission, without merging that PR. The follow-up above
preserves the supplied text and quotation.

The [Settings question](https://github.com/unicef/adt-studio/pull/1310#issuecomment-7662322709)
was [answered by Elias on 13 December](https://github.com/unicef/adt-studio/pull/1310#issuecomment-7677135421):
plain Save on every tab and conditional Save & leave are approved product direction,
not a pending question. His answer explicitly allows retaining Save & Re-run for
a layout change if saving it alone is unsafe for preview/export. The amendment’s
source-based layout exception is a technical application of that conditional
permission and still needs implementation evidence/review; it is not permission
to remove Save for unrelated settings. Cancel writes nothing and zero-work Re-run
remains disabled.

Editorial coherence changes distinguish historical provenance from missing-work
eligibility and replace the obsolete five-locale count; the cross-document change
list also names the revised SB-AC-5 receipt clause. Technical reconciliation
in the amendment covers imported/manual blanks, per-version classification,
Settings receipts, frozen resources and full-window no-content guards. These are
specified proposals, not further words attributed to Elias. “Every page” in the
scenario table means ordinary eligible work after protection, not forced generation
of B1-current AI. The no-work legacy row assumes nonblank pages. No persistent
legacy status is added; the existing merge confirmations still disclose A3’s scoped
unknown-page consequence alongside the Re-run and section Re-render disclosures.
The original 6 December record remains unchanged for attribution/history.

## Confirmation and product sign-off — 21 December 2026

[Elias accepted the rewritten attribution and decision-summary sentences](https://github.com/unicef/adt-studio/pull/1310#issuecomment-7923989171).
His [product sign-off at `85c7d311c`](https://github.com/unicef/adt-studio/pull/1310#issuecomment-7927110664)
accepts the incorporated decisions and the layout exception, including the reason
“To change this book’s layout, use Save & Re-run.” It adds one translated line to
the existing layout-switch dialog, without another screen or confirmation:

> “Translations, Easy Read and speech for page text will need to be generated again. Image captions are kept.”

The amendment’s source reconciliation checks quizzes, glossary and TOC separately;
it does not expand the list without the same catalog-ID consequence. Earlier
versions remain in history. Elias reported reading the code rather than running a
switch; this records product direction, not runtime/translation acceptance.
