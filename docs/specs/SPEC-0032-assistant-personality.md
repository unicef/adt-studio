---
id: SPEC-0032
title: ADT Wizard visual identity and customization
status: in-review
owner: "@Eliezir"
approvers: []
issues: ["#333"]
prs: ["#1325"]
adr: ""
created: 2026-12-20
updated: 2026-12-20
---

# ADT Wizard visual identity and customization

## Problem and goals

The ADT Wizard is intended to be the familiar face of AI interactions across Studio. Today it guides people through Add Book. People who prefer a different look should be able to choose one and recognize the same assistant throughout that flow.

The [picker proposal in #1325](https://github.com/unicef/adt-studio/pull/1325) introduces this choice. Reviewers found that the description promised a different speaking style throughout Add Book and [missed idle blinking](https://github.com/unicef/adt-studio/pull/1325#discussion_r4964328713). They also saw a random draw override [a manual choice](https://github.com/unicef/adt-studio/pull/1325#discussion_r4964328668) and [complete after Pause](https://github.com/unicef/adt-studio/pull/1325#discussion_r4964328695).

## Proposed experience

**Choose once, change later.** Offer the same optional picker in onboarding under **Meet ADT** and in **Settings → Appearance**. Show a preview, a short description, the available characters, **Surprise me** and **Pause**. Save each choice immediately in the current Studio profile. Continue keeps the existing selection. Use the default for missing, invalid or retired preferences and map recognized IDs from earlier builds to their corresponding characters.

**Give each character a greeting.** The picker displays a distinct, predefined, localized line for each character. For example, the proposed Pirate greets the user with “Ahoy! ADT at yer service. Got a PDF? Let's find the treasure.” Settings should explain that the choice changes how the Wizard looks in Add Book and how it greets you here. The selected artwork follows the user through Upload, reading progress and chat. Every character provides the same guidance, message wording, AI prompts, recommendations and functionality.

**Make selection predictable.** Use a labeled native radio group with arrow-key selection, visible focus, accessible descriptions and a checked indicator distinguishable without color. Interacting with the group keeps the user on the onboarding step. Surprise me highlights the options in turn, selects a different character, keeps focus on the button and politely announces the result. Activating any tile during a draw cancels it immediately, even when the tile is already checked.

**Control picker motion.** The preview can follow the pointer with its eyes, react to activation by pointer or keyboard, blink and move its mouth as words appear. Automatic idle motion settles after five seconds. Pause cancels the draw, preserves the last committed choice, ends one-off effects and reveals the complete greeting immediately. Resuming motion leaves interrupted effects finished. With Pause or system reduced motion active, choices and greetings appear immediately, including random picks.

**Allow intentional idle blinking in Add Book.** Full-size character poses on the mode selection, help and completion screens can blink occasionally while waiting for input. In chat, including Upload, only the latest avatar can blink. Earlier chat avatars and roster thumbnails stay still. The talking bob follows speech. System reduced motion suppresses decorative movement throughout these surfaces. Hidden documents suppress idle blinking. Pause is local to the picker.

## Character creation and interactive SVG faces

A character pairs a transparent illustration with a shared SVG face. An optional foreground layer covers parts of the face, such as the area behind a fringe. Face anchors place and tilt the eyes, brows and mouth on the illustrated page. The preview uses the pointer position and greeting progress to update gaze and mouth shape. Add Book uses the same face for expressions such as thinking and celebrating. Separate illustrations show props and actions in the Upload steps and reading scene.

New characters should reuse those interactions through artwork, metadata and face configuration. The [character creation guide in the implementation PR](https://github.com/unicef/adt-studio/blob/design/wizard-agent/apps/studio/src/components/wizard/auto/guided/shared/art/assistant-characters.md) covers asset preparation, registration, SVG alignment, localization and validation. It lives alongside the picker in `shared/art/assistant-characters.md`.

## Product and design review

All proposals await independent review. Product and design still need to decide whether users choose personalities of one assistant or individually named characters, and which term the interface should use.

Classic is the proposed default. The names, artwork, styles, roster size and default are provisional. Reviewers can assess the behavior independently of the final cast.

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

## Alternatives and scope

Keeping a single appearance would avoid the picker and its assets but leave the personalization request unmet. Character-specific Add Book dialogue would multiply translation and review work across every step. The proposal limits distinctive wording to one localized picker greeting per character.

The initial scope covers Studio onboarding, Settings, Add Book and a local preference. Other AI surfaces, uploaded characters and synchronization across devices are future considerations. Book storage, exports, server APIs, generation, AI behavior and prompt contracts are outside this change.

## Acceptance criteria

- [ ] AC-1: Onboarding and Settings offer the same available characters and preview the selected one.
- [ ] AC-2: Continue works without a manual pick and preserves a valid existing choice.
- [ ] AC-3: The preference survives restart, resolves known older IDs and falls back safely for missing, invalid or retired values.
- [ ] AC-4: The selected character appears consistently in Upload illustrations, reading progress and chat.
- [ ] AC-5: Each character has a distinct localized picker greeting. Settings accurately describes where it appears.
- [ ] AC-6: Changing characters preserves Add Book wording, AI requests, recommendations and processing behavior.
- [ ] AC-7: Surprise me selects a different character. Activating any tile mid-draw cancels all pending selection changes.
- [ ] AC-8: Pause immediately stops picker motion and reveals the complete greeting. Resuming avoids replay. Paused and reduced-motion picks settle immediately.
- [ ] AC-9: Only eligible Add Book avatars blink at rest. Hidden documents suppress blinks and reduced motion suppresses decorative movement.
- [ ] AC-10: Keyboard and screen-reader users can navigate, identify the selection, trigger the preview reaction and hear the random result without advancing onboarding. Focus and selection remain clear in both themes.
- [ ] AC-11: All picker content is translated and fits in every supported Studio locale.
- [ ] AC-12: A new character can use the existing picker, expressions and interactions without custom animation logic.
- [ ] AC-13: The character guide covers artwork, registration, face positioning, localization and validation.

## Test plan

These are planned checks for implementation review. Use the AC identifiers in test titles.

| Criterion | Check |
| --- | --- |
| AC-1, AC-2 | Walk through both entry points with a fresh profile and an existing choice. Exercise Continue and keyboard navigation. |
| AC-3 | Cover fallback and earlier IDs in `use-assistant-prefs.test.ts`. Restart Studio and check the saved choice. |
| AC-4, AC-5 | Compare each picker greeting, Settings description, Upload steps, reading illustration and chat avatar. |
| AC-6 | Compare Add Book copy and captured request inputs for the same book and settings with two different characters. |
| AC-7, AC-8 | In `AssistantPicker.test.tsx`, advance timers through manual interruption, Pause during a draw and greeting, resumption and reduced motion. Exercise the real greeting hook. |
| AC-9 | In `loop.test.ts`, check blink eligibility, hidden state and reduced motion. Check the mode selection, help and completion poses, Upload and a multi-message chat while idle and talking. |
| AC-10 | Check native radio navigation, focus, the preview reaction, descriptions and live announcements with a keyboard and screen reader in both themes. |
| AC-11 | Extract and strictly compile Lingui catalogs. Inspect translated names, descriptions and greetings at desktop sizes. |
| AC-12, AC-13 | Follow the guide with a temporary tenth character. Check long translations and keyboard focus in the 900 × 620 onboarding window and 440 px tall Settings picker. Verify shared interactions, artwork and small avatars, then discard the fixture. |

## Rollout

Review the spec first. Obtain product and design sign-off on the identity model, wording and cast before shipping. Evaluate [implementation PR #1325](https://github.com/unicef/adt-studio/pull/1325) against the approved criteria and verify the desktop release build. Reverting the presentation change restores the previous appearance without modifying books.
