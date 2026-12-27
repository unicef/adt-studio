# Storyboard product decisions supplied on 2026-12-06

Elias's decision, supplied verbatim by Kemal on 6 December 2026 in the coordinator
chat “Prioritize Post-Spec Implementation”. The reply requests two separate
draft amendment PRs and names their reviewers. No public comment URL was supplied; this record does not impersonate Elias or claim a GitHub approval.
Alexey (@rechkunov) is the technical reviewer; Elias (@elasticsounds) gives product
sign-off on the amendment. The original SPEC-0002 approval remains separate.

The source is the supplied JSON `elias-decisions-20261206.json`, retained locally
under `.local-docs/next-step-plan-20261130/` in the primary checkout. The section
below is an exact excerpt of its `text` field, not an agent paraphrase. The rest
of the reply assigns #1201 first, this A1–A4 preservation delivery next, then
Storyboard #1205 B1/B3/B4/B5; #736, #747 and #649 follow before broader #1205 work.
No #1205 implementation is a prerequisite for this preservation amendment.

This source records product direction. The draft amendment's technical
reconciliation, acceptance criteria and exact auxiliary UI copy still need the
named reviews; supplied decisions do not certify implementation or release tests.

## Verbatim A1–A4 excerpt

**A1. Pages made before edits were tracked. Approved, with the dialog defined.**

- A page with no recorded author counts as unknown and is kept on re-run, as in SPEC-0002. Imported pages are kept too. Opening a book never relabels or regenerates anything.
- The existing Storyboard re-run dialog lists two groups. Each has its own box, unticked every time the dialog opens:
  - "Also regenerate pages made before edits were tracked"
  - "Also regenerate pages edited manually"
- Show page numbers, not version numbers. If nothing would be regenerated, the dialog says so.
- Old pages show the existing "Legacy · protected" label.

**A2. What sets the badge. Approved, with this list.**

There is one badge, the existing "Edited manually", from the same component Sectioning, TOC and Quizzes use.

Sets the badge:
- a saved change in the Storyboard editor: text, images, markup, layout, style, scripts or activity answers, including a font change on one element;
- an accepted Ask AI or assistant edit;
- a re-render with typed instructions.

Leaves the badge as it was:
- a re-render of one section with no instructions;
- a book-wide font or typography change;
- text carried over from Sectioning, and automatic repairs;
- a save that changes nothing, which also writes no new version.

Removes the badge:
- restoring a generated version (A3);
- regenerating the whole page, through a box in the re-run dialog or a merge that re-renders the whole page.

A save that mixes an edit with anything else counts as an edit.

**A3. Re-rendering, reverting and merging on a page with the badge. Approved, with changes.**

- **Per page,** as you propose.
- **Section Re-render: no second dialog.** The existing Re-render box, the one with the optional instructions field, gets one extra line when the page has the badge: "This page has manual edits. Only this section will be replaced. The current version stays in history." On an old page it starts "This page may have manual edits." Clicking Re-render there is the consent. Other sections are never touched, and the badge stays.
- **Revert.** Add Sectioning's "Revert manual edits" button to Storyboard. It restores the newest earlier generated version of the page. The badge goes, the page can be regenerated again, and the edited version stays in history. Restoring a generated version from the version list does the same. Where no generated version exists, as on old pages, the button is unavailable with the message Sectioning already uses.
- **Merges replace Storyboard content, and that stays.** A cross-page merge still clears and re-renders both pages. The existing merge confirmation gets one sentence when a page involved has the badge: "Page 12 has manual edits. They will be lost." On an old page: "Page 12 may have manual edits. They will be lost." A same-page merge gets the same sentence, limited to the merged sections.
- A page left empty by a merge is not protected. The next run fills it.
- Sectioning's "Replace these pages and reset their Storyboard" already says manual edits are reset. No change there.

**A4. Switching between fixed and reflowable layout. Approved as written.**

Use the same re-run dialog. A switch rebuilds every page, so there are no boxes. The dialog says every page will be rebuilt, lists the pages edited manually, and gives a count of pages made before tracking. Cancel leaves the book as it is. All-or-nothing publication stays as SPEC-0003 defines it.
