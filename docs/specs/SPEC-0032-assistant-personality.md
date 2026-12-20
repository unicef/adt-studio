---
id: SPEC-0032
title: ADT assistant personality in Studio
status: in-review
owner: "@Eliezir"
approvers: []
issues: ["#333"]
prs: []
adr: ""
created: 2026-12-20
updated: 2026-12-20
---

## Problem

ADT had a fixed appearance in Add Book. The picker in [PR #1325](https://github.com/unicef/adt-studio/pull/1325) adds a choice during onboarding and in Settings. Its [implementation review](https://github.com/unicef/adt-studio/pull/1325#discussion_r4964328713) found that the PR description and the app disagree about idle blinking and where character-specific wording appears. The review also reproduced a draw overriding a manual selection or completing after Pause.

## Proposed design

- **Picker and preference.** Offer the same nine options in onboarding (**Meet ADT**) and **Settings → Appearance**: Classic, Scientist, Emo, Rocker, Pop singer, Painter, Pirate, Sensei and Hooper. The selection is optional and saves immediately in the current Studio profile. Continue keeps the existing valid choice, with Classic as the fallback for missing, invalid or retired values. Recognized IDs from earlier test builds resolve to their corresponding characters.
- **Wording and artwork.** The picker gives each personality its own localized written greeting. Add Book shows the chosen character in its artwork and avatars and continues to call the assistant ADT. Add Book guidance, message wording, AI prompts and recommendations stay the same for every personality. Settings copy describes the appearance change and the picker greeting.
- **Keyboard and random selection.** Use a labeled native radio group with visible focus, arrow-key selection and a checked state available to assistive technology. Using the roster does not advance onboarding. Surprise me picks a different character, keeps button focus and announces the result. Activating any tile during the draw cancels it, including activating the currently selected tile again.
- **Motion in the picker.** Pause immediately cancels an active draw, keeps the committed choice, ends its one-off effects and shows the complete greeting. Resuming does not replay an interrupted draw or greeting. While paused or with system reduced motion, Surprise me still picks immediately without the spin, and greetings appear in full.
- **Motion in Add Book.** An occasional short blink while idle is intentional on the visible Upload or pose avatar and the latest chat avatar. Older chat avatars and the picker roster do not blink. The talking bob is tied to the talking state. System reduced motion suppresses decorative blinking and bobbing, and hidden documents do not blink. The picker’s Pause control applies within the picker.

Keeping Classic alone would avoid the picker and its tests but would leave users without the requested choice. Adding personality-specific Add Book dialogue would require changes across the flow and extra translations for nine voices. This spec uses the shared picker and visual variants.

## Non-goals and impact

This is a Studio UI and local-preference change. Book data, exports, server APIs, pipeline behavior and prompt contracts are outside its scope. The choice does not follow a user between profiles or devices. There are no changes to the book schema, stable entity identifiers or staleness rules.

## Acceptance criteria

- [ ] AC-1: Both entry points show the same nine choices. A selection survives reload in the current profile and appears in Add Book. Missing, invalid and retired values use Classic, and recognized test-build IDs retain their character.
- [ ] AC-2: The radio group works with keyboard and assistive technology without advancing onboarding. A completed draw announces its result. Manually activating any tile mid-draw cancels the draw and preserves the manual choice.
- [ ] AC-3: Pause ends a draw and reveals the complete greeting immediately, including when pressed mid-greeting. Resuming does not replay interrupted effects. Paused and reduced-motion picks settle immediately.
- [ ] AC-4: The visible Upload or pose avatar and latest chat avatar can blink at rest. Older chat avatars stay still. System reduced motion suppresses blinks and the talking bob, and hidden documents suppress blinks.
- [ ] AC-5: In-character wording stays in the picker. Settings accurately describes the appearance change, and switching characters leaves Add Book message text, prompts and recommendations unchanged. Picker strings are available in every supported Studio locale.

## Test plan

| AC | Level | Planned check |
| --- | --- | --- |
| AC-1 | Unit and Studio walkthrough | `AC-1: resolves missing, invalid and legacy personality preferences`; reload and confirm the selected character in both entry points and Add Book |
| AC-2 | Component and keyboard walkthrough | `AC-2: a manual choice cancels a pending draw`; exercise native radios, onboarding navigation, the checked tile and the live announcement |
| AC-3 | Component with real greeting timers | `AC-3: Pause cancels a draw and completes the greeting without replay`; verify reduced motion and a pick made while paused |
| AC-4 | Animation and Studio walkthrough | `AC-4: only eligible avatars blink and reduced motion suppresses the blink`; compare idle and talking states in Upload and chat |
| AC-5 | Studio walkthrough and Lingui | `AC-5: a personality switch changes the picker greeting and Add Book artwork`; compare unchanged Add Book copy and run strict catalog compilation |

## Rollout

Review and merge the spec first. Review the implementation in [PR #1325](https://github.com/unicef/adt-studio/pull/1325) against the approved criteria. Confirm the desktop release build before marking the spec verified. Reverting the UI returns to the fixed look without changing book data.
