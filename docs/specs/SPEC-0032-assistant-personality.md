---
id: SPEC-0032
title: ADT Wizard visual identity and customization
status: in-review
owner: "@Eliezir"
approvers: []
issues: ["#1400"]
prs: ["#1325"]
adr: ""
created: 2026-12-20
updated: 2026-12-21
---

# ADT Wizard visual identity and customization

## Problem (with evidence)

The ADT Wizard is intended to be the familiar face of AI interactions across Studio. Today it guides people through Add Book. People who prefer a different look should be able to choose one and recognize the same assistant throughout that flow.

The [picker proposal in #1325](https://github.com/unicef/adt-studio/pull/1325) introduces this choice. Reviewers found that the description promised a different speaking style throughout Add Book and [missed idle blinking](https://github.com/unicef/adt-studio/pull/1325#discussion_r4964328713). They also saw a random draw override [a manual choice](https://github.com/unicef/adt-studio/pull/1325#discussion_r4964328668) and [complete after Pause](https://github.com/unicef/adt-studio/pull/1325#discussion_r4964328695).

## Goals

- Let people choose the Wizard’s appearance during onboarding and change it later in Settings.
- Carry that choice through Add Book while keeping guidance consistent for everyone.
- Give each character a localized picker greeting and make the picker usable with a keyboard, a screen reader and reduced motion.

## Non-goals

- Adding the Wizard to other AI interactions in Studio.
- Uploading custom characters or syncing choices across devices.
- Writing character-specific dialogue outside the picker or changing AI prompts, recommendations or processing.
- Changing books, exports or server APIs.

## Proposed design

### Options and rough costs

| Option | Cost and trade-off |
| --- | --- |
| Keep the existing Wizard | No new assets, strings or implementation work. People still cannot choose a look. |
| Offer visual variants with distinct picker greetings (proposed) | The draft changes about 3,000 lines of code, styles and tests and adds 2.06 MB of assets net. Nine greetings across six locales require 54 localized versions. See [Rollout](#rollout) for the measured costs. |
| Also vary dialogue throughout Add Book | On top of the picker, each shared message rewritten for all nine characters would require 54 versions across six locales instead of six. Each edit would need review for consistent guidance across those variants. |

A written greeting gives each character a distinct style in the preview. Keeping the instructions shared gives everyone the same help and limits the ongoing translation work.

### Picker and Add Book behavior

**Choose once, change later.** Offer the same optional picker in onboarding under **Meet ADT** and in **Settings → Appearance**. Show a preview, a short description, the available characters, **Surprise me** and **Pause**. Continue keeps the existing selection.

**Remember the choice on this computer.** Studio immediately saves the selected character ID in browser local storage (`localStorage`, key `adt.assistant`). Studio keeps the preference out of application API payloads, AI requests, books and exports. In hosted Studio, the browser requests artwork using URLs that contain character IDs. A server access log can therefore reveal which character appeared in Add Book.

- In the packaged desktop app, onboarding and the main window share the same address (`app://adt.studio`). The choice survives quitting and reopening the app for the same operating system user.
- When Studio runs on a server, the choice belongs to one browser profile and one origin (scheme, host and port). Tabs at that origin share the choice. Another browser profile or origin has its own preference.

If storage blocks a write, the new choice still works in the current window but may be lost on reload. On startup, map recognized older IDs to their current characters and use the default for missing, unreadable, invalid or retired values.

**Give each character a greeting.** The picker displays a distinct, predefined, localized line for each character. For example, the proposed Pirate greets the user with “Ahoy! ADT at yer service. Got a PDF? Let's find the treasure.” Settings should explain that the choice changes how the Wizard looks in Add Book and how it greets you here. The selected artwork follows the user through Upload, reading progress and chat. Every character provides the same guidance, message wording, AI prompts, recommendations and functionality.

**Make selection predictable.** Use a labeled native radio group with arrow-key selection, visible focus, accessible descriptions and a checked indicator distinguishable without color. Interacting with the group keeps the user on the onboarding step. Surprise me highlights the options in turn, selects a different character, keeps focus on the button and politely announces the result. Activating any tile during a draw cancels it immediately, even when the tile is already checked.

**Control picker motion.** The preview can follow the pointer with its eyes, react to activation by pointer or keyboard, blink and move its mouth as words appear. Automatic idle motion, including the final blink, finishes within five seconds of the latest greeting or interaction. Pause cancels the draw, preserves the last committed choice, ends one-off effects and reveals the complete greeting immediately. Resuming motion leaves interrupted effects finished. With Pause or system reduced motion active, choices and greetings appear immediately, including random picks.

**Limit idle blinking in Add Book.** A character may blink briefly when a pose appears or changes, a new assistant message arrives or the user activates a button or choice. Each event starts a window of at most five seconds, including time for the blink to finish. The character then stays still until the next such event. Reading, typing, scrolling and pointer movement do not restart the window. This limits automatic idle motion alongside other content under [WCAG 2.2.2](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html).

Eligible faces are the mode selection, help and completion poses and the latest chat avatar, including Upload. Earlier chat avatars and roster thumbnails stay still. The talking bob follows speech. System reduced motion suppresses decorative movement throughout these surfaces. Hidden documents suppress idle blinking. Pause is local to the picker.

## Character creation and interactive SVG faces

A character pairs a transparent illustration with a shared SVG face. An optional foreground layer covers parts of the face, such as the area behind a fringe. Face anchors place and tilt the eyes, brows and mouth on the illustrated page. The preview uses the pointer position and greeting progress to update gaze and mouth shape. Add Book uses the same face for expressions such as thinking and celebrating. Separate illustrations show props and actions in the Upload steps and reading scene.

New characters should reuse those interactions through artwork, metadata and face configuration. Implementation PR [#1325](https://github.com/unicef/adt-studio/pull/1325) adds the [character creation guide](https://github.com/unicef/adt-studio/blob/8f16dd9a273028ad2b3ce982f6c62049e8301b6c/apps/studio/src/components/wizard/auto/guided/shared/art/assistant-characters.md), which covers asset preparation, registration, SVG alignment, localization and validation. It lives alongside the picker in `shared/art/assistant-characters.md`.

## Open questions

Elias is the proposed decision owner. January 11, 2027 is a proposed review date, pending his confirmation. The terminology decision blocks spec approval because it determines the picker label, Settings copy and translations in all six locales. If the date passes, the working choices below remain available for testing. Shipping still requires product and design sign-off.

| Question | Proposed owner | Review by | Default if unresolved |
| --- | --- | --- | --- |
| Are these personalities of one Wizard or individually named characters? | Elias | 2027-01-11 | Keep one ADT Wizard with visual variants and distinct picker greetings. |
| **Blocking** — What should the interface call the choice? | Elias | 2027-01-11 | Keep “ADT’s personality” in the draft and defer spec approval until the term is chosen. |
| What should each character be called? | Elias | 2027-01-11 | Retain the working names below. |
| Which artwork and styles should we use? | Elias | 2027-01-11 | Keep the current illustrations in #1325 for review. |
| Which characters should be included, and how many? | Elias | 2027-01-11 | Keep the nine candidates below together for testing. |
| Which character should new users see first? | Elias | 2027-01-11 | Keep Classic as the initial choice and fallback. |

## Proposed lineup

| Working name | Visual proposal |
| --- | --- |
| Classic | Blue book with a star wand |
| Scientist | Green book with round glasses and a test tube |
| Emo | Purple book with a fringe over one eye |
| Rocker | Red book with flames and a guitar |
| Pop singer | Baby blue book with a bow, heart sunglasses and a microphone |
| Painter | Yellow book with a paint-splashed apron and a palette |
| Pirate | Brown and gold book with an eye patch, a parrot and a peg leg |
| Sensei | Old master with a long white beard, black gi and wooden staff |
| Hooper | Basketball player in a navy jersey using a sports wheelchair |

### Representation and cultural review

Before finalizing the lineup, product and design review each character in the picker and across Add Book. Reviewers familiar with each supported locale check the name, screen-reader description, personality description and greeting alongside the artwork. Check for unintended stereotypes, jokes at a group’s expense and changes in meaning or gender introduced by translation.

Start with three questions, then apply the same review to the whole lineup.

- **Sensei.** Do the title, clothing, beard and expression together suggest a cultural caricature?
- **Pirate.** Does the humor come from the treasure hunt? Check how the eye patch and peg leg are depicted and described.
- **Hooper.** Does the artwork show a basketball player using a sports wheelchair naturally throughout the flow? Check that the local name and greeting convey basketball and that the description avoids framing disability as something to overcome.

## Impact map

| Area | What changes |
| --- | --- |
| Studio onboarding and Settings | Meet ADT and Appearance share the picker. Settings search includes the character names. |
| Local preferences | Studio stores the character ID locally and maps earlier IDs when reading the choice. Library and notification preferences reuse the same storage helper. |
| Add Book | Upload, reading progress, chat and standalone poses use the selected artwork and shared SVG expressions. |
| Lingui catalogs | Six Studio catalogs cover the picker, greetings, accessible descriptions and search terms. |
| Public assets | Studio ships the character illustrations with desktop and Docker builds. No new dependency is required. |

No book data or schema migration is required. Book entity IDs, versioning, staleness rules, package boundaries and prompt contracts stay unchanged.

PR #905 also edits Settings navigation and search. Both #905 and #1257 edit Studio catalogs. When integrating these changes, check that all Settings entries remain searchable and rerun Lingui extraction and strict compilation.

## Acceptance criteria

- [ ] AC-1: Onboarding and Settings offer the same available characters and preview the selected one.
- [ ] AC-2: Continue works without a manual pick and preserves a valid existing choice.
- [ ] AC-3: With persistent local storage available, the choice survives a desktop app restart or reopening the same Studio origin in the same browser profile. Other origins and profiles remain independent. Known older IDs resolve to their current characters. Missing, unreadable, invalid or retired values use the default.
- [ ] AC-4: The selected character appears consistently in Upload illustrations, reading progress and chat.
- [ ] AC-5: Each character has a distinct localized picker greeting. Settings accurately describes where it appears.
- [ ] AC-6: Changing characters preserves Add Book wording, AI requests, recommendations and processing behavior.
- [ ] AC-7: Surprise me selects a different character. Activating any tile mid-draw cancels all pending selection changes.
- [ ] AC-8: Picker idle motion finishes within five seconds, including any double blink. Pause immediately stops picker motion and reveals the complete greeting. Resuming avoids replay. Paused and reduced-motion picks settle immediately.
- [ ] AC-9: Only eligible Add Book avatars may blink. Idle blinking ends within five seconds of the last pose change, new message or control activation and stays stopped until the next such event. Hidden documents suppress blinks and reduced motion suppresses decorative movement.
- [ ] AC-10: Keyboard and screen-reader users can navigate, identify the selection, trigger the preview reaction and hear the random result without advancing onboarding. Every picker tile and button shows a visible keyboard focus indicator. In light and dark themes, both the focus ring and the checked indicator have at least 3:1 contrast against their adjacent backgrounds. The checked tile remains identifiable without colour, even after focus moves elsewhere.
- [ ] AC-11: All picker content is translated and fits in every supported Studio locale.
- [ ] AC-12: A new character can use the existing picker, expressions and interactions without custom animation logic.
- [ ] AC-13: The character guide covers artwork, registration, face positioning, localization and validation.
- [ ] AC-14: Product and design have reviewed every proposed character, and reviewers have checked its wording in every supported locale. All concerns are resolved before the lineup is finalized.

## Test plan

Automated checks use the AC identifiers in their test titles. The manual checks below cover the complete experience.

| Criterion | Check |
| --- | --- |
| AC-1, AC-2 | Check keyboard handling in `enterKey.test.ts`. Walk through both entry points first with no saved choice and then with an existing choice. Exercise Continue and keyboard navigation. |
| AC-3 | Check older IDs, fallback and cross-window changes in `use-assistant-prefs.test.ts` and `useJustPicked.test.ts`. In the packaged app, choose a non-default character during onboarding, quit fully, reopen and verify the choice in Settings and Add Book. |
| AC-3 | In a browser, choose a character and reopen Studio at the same origin. Verify the choice persists. Open a fresh browser profile at that origin and a fresh origin in the original profile. Both should start with the default. Clear the original site's storage and reload to verify fallback. |
| AC-4, AC-5 | Check the scene assets in `assistants.test.ts` and greetings in `LiveBuddy.test.tsx`. Compare each picker greeting, Settings description, Upload steps, reading illustration and chat avatar. |
| AC-6 | Compare Add Book copy and API and AI payloads for the same book and settings with two characters. Check that the selected ID is absent from these payloads, the book and the export. In hosted Studio, distinguish requests for character artwork from API calls. |
| AC-7, AC-8 | In `AssistantPicker.test.tsx`, advance timers through manual interruption, Pause during a draw and greeting, resumption and reduced motion. In `LiveBuddy.test.tsx`, run `AC-8: skips a scheduled blink too late to finish before the picker settles`, `AC-8: skips a late post-greeting blink` and `AC-8: the last allowed double blink has finished by five seconds`. |
| AC-9 | Use fake timers in `loop.test.ts` to check the five-second cutoff, delayed callbacks, restart, latest avatar, hidden state and reduced motion. Run `AC-9: settles a reused chat avatar until a new message or control activation` in `StillBuddy.test.tsx` and `AC-9: a delayed Look reply restarts one blink window on the same avatar` in `AskBox.test.tsx`. Observe mode selection, help, completion, Upload and a multi-message chat for 15 seconds each. Verify no idle blink after second five, including while typing or scrolling. Trigger another message or activate a choice and repeat. |
| AC-10 | In onboarding and Settings, use Tab and Shift+Tab to reach the radio group and each button. Use arrow keys to visit every tile. Check that focus stays visible and distinct from selection. With a screen reader, verify names, descriptions, checked state, preview activation and the announced result of Surprise me. Confirm onboarding stays on the same step. |
| AC-10 | For each character in light and dark themes, measure the focus ring and selection frame against their adjacent backgrounds using WCAG relative luminance. Include the tinted preview, Pause and the dimmed Surprise me button during a draw. Record the lowest ratio for each indicator and verify both reach 3:1. Move focus away and confirm the checked tile is still identifiable in grayscale. |
| AC-11 | Extract and strictly compile Lingui catalogs. Inspect translated names, descriptions and greetings at desktop sizes. |
| AC-12, AC-13 | Check artwork registration and SVG details in `assistants.test.ts` and `face.test.ts`. Follow the guide with a temporary tenth character. Check long translations and keyboard focus in the 900 × 620 onboarding window and 440 px tall Settings picker. Verify shared interactions, artwork and small avatars, then discard the fixture. |
| AC-14 | Record the artwork decision for each character and the wording decision for each character and locale in the implementation PR. Include the reviewer, any requested changes and the outcome of rechecking revised artwork or text. |

## Rollout

Review the spec first. Obtain product and design sign-off on the identity model, wording and cast before shipping.

### Review size and distribution cost

At `8f16dd9a`, [implementation PR #1325](https://github.com/unicef/adt-studio/pull/1325) changes 2,993 lines across 59 code, style and test files, plus 126 lines of contributor documentation and 1,014 lines across six translation catalogs. These counts include additions and deletions and exclude the spec PR.

The 46 new WebP images total 2,694,120 bytes (2.69 MB) and replace nine PNGs totaling 637,120 bytes. The net increase in Studio assets is 2.06 MB before packaging. Every desktop installer and Docker image includes these assets. Actual compressed download sizes may differ.

### Proposed review order

We request a one-time exception to the [roughly 1,000 changed lines per PR budget](../SPEC_DRIVEN_DEVELOPMENT.md#9-reviews-and-merging) for #1325. The reviewer has already tested the integrated flow and requested fixes on this draft. Keeping it together preserves those review threads and lets reviewers verify that a choice made in onboarding survives a restart and appears correctly in Add Book. The exception needs maintainer approval.

Review the changes in the following order. If maintainers decline the exception, split the implementation into focused PRs in this order, keeping tests and translations with the behavior they cover.

1. **Character data and preferences.** Check the artwork, character IDs, saved choices and fallback. Begin the representation review (AC-3, AC-14).
2. **Faces and motion.** Check SVG alignment, expressions, the idle time limit and the character guide (AC-9, AC-12, AC-13).
3. **Add Book.** Connect the selected character to Upload, reading and chat. Verify that guidance and processing stay the same (AC-4, AC-6).
4. **Picker and entry points.** Expose the choice in onboarding and Settings once Add Book can display it. Check greetings, keyboard access, motion controls and translations (AC-1, AC-2, AC-5, AC-7, AC-8, AC-10, AC-11). Complete the localized review before finalizing the lineup (AC-14).

Require re-review of the fixes and passing CI before merge. Verify the complete flow in a desktop release build before shipping. To roll back, revert the implementation in reverse landing order. No book data migration is needed.
