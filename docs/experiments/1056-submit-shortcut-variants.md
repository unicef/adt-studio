# Finding — Mobile activity shortcut variants

Issue #1056; branch `exp/1056-submit-shortcut-variants`.

**Question:** Which non-overlapping shortcut makes the inline Submit discoverable without replacing the reader's navigation controls?

**Time box:** 2026-12-20 → 2027-01-03. **Demo:** local API, book `5-Mat_Quinto_web`.

## What we tried

The software-keyboard viewport fix is already committed separately as `d70737ab8`; the reporter confirmed that it removes the white gap on their physical Android browser. The pointer-activation fix remains in `060f8d8f1`.

Open `/api/books/5-Mat_Quinto_web/adt-preview/pg009_sec003.html?activity-controls=dock` on the API server. The selector at the start of the activity switches between:

- `dock`: icon-only shortcut added to the existing navigation bar.
- `bar`: a labeled shortcut in an additional reserved row, leaving navigation controls available.
- `inline`: a hint and shortcut before the activity, with no floating shortcut.
- `edge`: a 24×48px tab flush with the inline-end edge, shown only while Submit is below the visible area. It is a disclosure button (`aria-expanded`, `aria-controls`) that slides out the labeled "Go to Submit" shortcut. The collapsed panel is `inert`; Escape collapses it and returns focus to the tab; focusing content under the open panel collapses it; it stays mounted while it holds focus; motion is skipped with reduced motion. The reporter rejected the first three variants because they still cover or displace content.

The choice persists in the same tab through session storage. An explicit query parameter overrides that choice. A fresh tab without the parameter retains the original reader UI.

The full reader keeps space reserved for the hidden shortcut so reaching Submit does not resize the bar or move the button. Navigation may wrap and uses 44px icon targets with enlarged text. Scroll padding keeps focused controls outside the reserved chrome band.

The standalone bundle has no reader navigation bar to extend. For `dock` and `bar`, it instead reserves its own footer band; `inline` stays in document flow.

No book data or saved entities are changed. These are comparison prototypes, not production implementations to merge.

## What we learned

- Changing the bar's dimensions when the shortcut disappears can move Submit. Keeping the slot reserved prevents that movement.
- At 200% text, allowing every icon target to scale with `rem` can leave insufficient space with a 280px viewport. Fixed 44px icon targets, wrapping navigation, and removing redundant row padding preserve room for the inline Submit in the tested fixture.
- Scroll padding is necessary for keyboard focus and explicit scrolling to respect the occupied navigation band.
- Chromium fixtures cover both reader bundles, 320/375px widths, 100/200% text, touch/mouse/keyboard activation, and nine hit-test samples plus a touch on a focused rightmost cell in a 12-column grid.
- The selector, reload persistence, shortcut focus transfer without validation, and Submit's lower-edge activation are exercised in the browser tests.

Run `pnpm --filter @adt/runtime test:mobile-submit` for the 24 original scenarios, and `pnpm --filter @adt/runtime test:shortcut-variants` for the 72 variant scenarios.

Verification on 2026-12-20: 617 runtime tests, all 96 Chromium scenarios, runtime typecheck and build passed. The browser tests include six scoped axe checks of the new controls, with no automated violations. The three modes were also opened against the real book's API preview. React Doctor reports only an intentional sequential-resize loop in the browser test.

The comparison selector adds bundle weight; remove it and the rejected implementations before proposing a production fix. The additional row also consumes reading space even when its shortcut is hidden.

## Recommendation

Pending the reporter's physical-device comparison. Do not merge the experiment branch as a production solution.

Not verified: the new variants with a real software keyboard, iOS, external EPUB/WebPub hosts, screen-reader operation, or every translated label at enlarged text. Short desktop viewports simulate available space, not a software keyboard.
