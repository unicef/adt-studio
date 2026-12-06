import type { I18n } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import { toast } from "sonner"
import { PackagingWarning } from "@adt/types"

/**
 * Pull the packaging warnings out of a task result or a synchronous response.
 *
 * Packaging and export report what they had to leave out of the bundle through
 * whichever channel the caller used — `task.result` when the work was queued,
 * the response body when a cache hit answered inline — and both carry the same
 * `warnings` field. Reading it defensively (rather than asserting the shape)
 * keeps an older task record, or a task kind that carries no warnings, from
 * throwing here.
 */
export function readPackagingWarnings(result: unknown): PackagingWarning[] {
  if (typeof result !== "object" || result === null) return []
  const parsed = PackagingWarning.array().safeParse(
    (result as { warnings?: unknown }).warnings,
  )
  return parsed.success ? parsed.data : []
}

/**
 * A single sentence naming what was omitted and how to fix it, or null when
 * nothing was.
 *
 * The warnings arrive as data because they are produced in `@adt/pipeline`,
 * which has no access to these catalogs — the wording belongs here.
 */
export function describePackagingWarnings(
  warnings: PackagingWarning[],
  i18n: I18n,
): string | null {
  if (warnings.length === 0) return null

  const missing = [...new Set(warnings.filter((warning) => warning.kind === "missing-storyboard").map((warning) => warning.pageId))].sort()
  const missingTotal = missing.length
  const shownMissing = missing.slice(0, 20)
  const missingList = shownMissing.join(", ")
  const ownership = warnings.filter((warning) => warning.kind === "orphaned-rendering")
  const changed = warnings.filter(warning => warning.kind === "storyboard-source-changed").length
  const sourceMessage = changed ? i18n._(msg`Source content changed after some Storyboard output was saved. The saved output remains available.`) : ""
  // The bundle was still built: only these resources are absent from it.
  const assets = warnings.filter(warning => warning.kind === "missing-asset")
  const assetTotal = assets.length
  const assetPages = [...new Set(assets.map(warning => warning.pageId).filter(Boolean))].sort()
  const assetPageList = assetPages.slice(0, 20).join(", ")
  const assetMessage = !assetTotal ? ""
    : assetPages.length
      ? i18n._(msg`The bundle was built, but ${assetTotal} image or media file(s) it refers to were not found and are missing from it. Pages affected (showing up to 20): ${assetPageList}. Check the images on those pages, then build again.`)
      : i18n._(msg`The bundle was built, but ${assetTotal} image or media file(s) it refers to were not found and are missing from it.`)
  const coverageMessage = missingTotal ? i18n._(msg`This bundle is incomplete. Storyboard output is missing on ${missingTotal} page(s) (showing up to 20): ${missingList}. Render those pages to complete it.`) : ""
  const unreadable = [...new Set(warnings.filter(warning => warning.kind === "unreadable-page").map(warning => warning.document).filter(Boolean))].sort()
  const unreadableTotal = unreadable.length
  const unreadableList = unreadable.slice(0, 20).join(", ")
  const unreadableMessage = unreadableTotal ? i18n._(msg`The export was built, but ${unreadableTotal} page(s) may not open in an EPUB reader. Documents affected (showing up to 20): ${unreadableList}. Review those pages before sharing.`) : ""
  // A kept imported quiz design (SPEC-0030) that wasn't used.
  const designs = warnings.filter(warning => warning.kind === "quiz-design-not-used")
  const replacedDesigns = designs.filter(warning => warning.reference)
  const refusedDesigns = designs.filter(warning => !warning.reference)
  const designMessage = [
    ...replacedDesigns.map(warning => i18n._(msg`Quiz ${warning.pageId} replaced ${warning.reference ?? ""}, which had the imported design, so it uses Studio's design. You can apply the imported design to it in Quizzes.`)),
    ...(refusedDesigns.length ? [i18n._(msg`The kept design of ${refusedDesigns.map(warning => warning.pageId).join(", ")} failed Studio's checks, so Studio's design was used.`)] : []),
  ].join(" ")
  if (!ownership.length) return [coverageMessage, sourceMessage, assetMessage, unreadableMessage, designMessage].filter(Boolean).join(" ") || null
  const pages = [...new Set(ownership.map((w) => w.pageId))].sort()
  const pageTotal = pages.length
  const pageList = pages.filter(page => !shownMissing.includes(page)).slice(0, 20 - shownMissing.length).join(", ") || i18n._(msg`No additional page IDs shown`)
  return [coverageMessage, sourceMessage, i18n._(
    msg`Some content was left out of the bundle: ${ownership.length} rendered section(s) on ${pageTotal} page(s) (showing up to 20): ${pageList} have no verified section owner, so they could not be included. Their content and history are retained. Review their section identities in Storyboard, then package again.`,
  ), assetMessage, unreadableMessage, designMessage].filter(Boolean).join(" ")
}

/**
 * Warn the user about anything packaging omitted, from any completion channel.
 *
 * Every path that packages has to call this. A short bundle is not an error —
 * the run succeeds and the download starts — so an unread `warnings` field is
 * indistinguishable to the user from a clean build.
 */
export function toastPackagingWarnings(source: unknown, i18n: I18n): void {
  const omitted = describePackagingWarnings(readPackagingWarnings(source), i18n)
  if (omitted) toast.warning(omitted)
}
