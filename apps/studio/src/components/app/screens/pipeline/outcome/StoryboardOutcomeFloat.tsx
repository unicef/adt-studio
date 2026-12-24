import { useEffect, useRef, useState } from "react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { ArrowRight, Play, RefreshCw, RotateCcw, SkipForward } from "lucide-react"
import { STORYBOARD_HEX } from "@/components/app/screens/pipeline/shared/plugins"
import { wouldLoseActivity } from "@/components/app/screens/pipeline/canvas/editing/sectioningDraft"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import type { StaleNotice } from "@/components/app/screens/pipeline/canvas/stale/useStaleNotice"
import type { PageRetry } from "@/components/app/screens/pipeline/runs/usePageRetry"
import type { StageRerun } from "@/components/app/screens/pipeline/runs/useStageRerun"
import { OutcomeNotice } from "./OutcomeNotice"
import { useStageOutcome } from "./useStageOutcome"
import type { StageOutcome } from "./outcome"
import { usePageWords } from "@/components/app/screens/pipeline/steps/shared/list/pageWords"

/**
 * The Storyboard canvas's outcome (failed-empty design §3.4): a floating row at the top of the canvas
 * (where the stale chip floated), folded to a chip after the first click on the canvas so it doesn't sit on
 * the page while the user edits; it can't be dismissed while the problem stands. Failure wins; out of date
 * shows when nothing failed. On a failed page the row is about that page, with "Try this page".
 */
export function StoryboardOutcomeFloat({
  label,
  pages,
  page,
  rerun,
  stale,
  retry,
}: {
  label: string
  pages: readonly PipelinePage[]
  page: PipelinePage | null
  rerun: StageRerun
  stale: StaleNotice
  retry: PageRetry
}) {
  const { t } = useLingui()
  const pageWords = usePageWords()
  const { outcome: found, others } = useStageOutcome({
    label,
    slug: "storyboard",
    pages,
    hasOutput: true,
    retry: { run: rerun.run, canRun: rerun.canRun, reason: rerun.disabledReason },
    onOpenPage: stale.onSelectPage,
  })
  // A warning waits behind pages that are out of date: those have something to do.
  const warning = found?.kind === "warning" ? found : null
  const failure = warning ? null : found
  const rebuild = stale.rebuild
  const pageFailed = !!page && !!failure?.pages.some((failed) => failed.pageId === page.pageId)
  const outdated = stale.outdatedIds.length
  const customActivity = t`This page has a custom activity, and rebuilding would remove its script. Use HTML source or Ask AI instead.`
  const customActivities = outdated === 1 ? customActivity : t`These pages have a custom activity, and rebuilding would remove its script. Use HTML source or Ask AI instead.`

  const name = page ? pageWords.page(page) : ""
  const staleName = stale.page ? pageWords.page(stale.page) : ""

  let outcome: StageOutcome | null = null
  if (failure && pageFailed && page) {
    const pageId = page.pageId
    const guarded = new Set(pages.filter(wouldLoseActivity).map((p) => p.pageId))
    const retryable = failure.pages.map((failed) => failed.pageId).filter((id) => !guarded.has(id))
    const n = retryable.length
    const blocked = rebuild.disabledReason ?? (guarded.has(pageId) ? customActivity : undefined)
    outcome = {
      ...failure,
      title: t`${plural(pageWords.size(page), { one: `${name} wasn't built`, other: `${name} weren't built` })}`,
      body: guarded.has(pageId) ? customActivity : page.hasRendering ? (n > 1 ? t`You are looking at its last version. Try it again, or try all ${n}.` : t`You are looking at its last version. Try it again.`) : t`This page has no Storyboard output yet. Retry it, or re-run Storyboard.`,
      action: { label: t`Try this page`, icon: RotateCcw, onClick: () => rebuild.rebuild([pageId]), disabled: !!blocked, disabledReason: blocked },
      extras: n > 1 ? [{ key: "all", label: t`Try all ${n}`, icon: RotateCcw, onClick: () => rebuild.rebuild(retryable) }] : [],
    }
  } else if (page?.hasRendering && !page.isDiscarded && retry.skipped) {
    outcome = {
      slug: "storyboard",
      kind: "partial",
      tone: "attention",
      icon: SkipForward,
      title: t`Page skipped`,
      body: t`This page was skipped in its last run. Its previous rendering is kept until it renders again.`,
      action: { label: retry.label, icon: retry.resuming ? Play : RotateCcw, onClick: retry.run, disabled: !!retry.disabledReason, disabledReason: retry.disabledReason ?? undefined },
      extras: [],
      details: null,
      pages: [],
      items: 0,
      fresh: false,
    }
  } else if (failure) {
    const first = failure.pages[0]
    const n = failure.pages.length
    const where = first ? pageWords.pageInText(first) : ""
    outcome =
      failure.kind === "partial" && n > 0
        ? {
            ...failure,
            body: t`${plural(n, { one: "This page still shows its last version.", other: "These pages still show their last version." })}`,
            extras: first ? [{ key: "open", label: t`Open ${where}`, icon: ArrowRight, onClick: () => stale.onSelectPage(first.pageId) }] : [],
          }
        : failure
  } else if (outdated > 0 || stale.pageOutdated) {
    const nextId = stale.nextId
    const current = stale.pageOutdated && stale.page
    const targets = current && stale.page ? stale.rebuildIds.filter((id) => id === stale.page?.pageId) : stale.rebuildIds
    const leftOut = current ? 0 : outdated - targets.length
    const reason = current || outdated === 1 ? t`Sectioning changed after it was built.` : t`Sectioning changed after they were built.`
    const noTarget = current ? customActivity : customActivities
    const blocked = rebuild.disabledReason ?? (targets.length > 0 ? undefined : noTarget)
    outcome = {
      slug: "storyboard",
      kind: "stale",
      tone: "attention",
      icon: RefreshCw,
      title: current && stale.page ? t`${plural(pageWords.size(stale.page), { one: `${staleName} is out of date`, other: `${staleName} are out of date` })}` : t`${plural(outdated, { one: "# page is out of date", other: "# pages are out of date" })}`,
      // The line is cut in a narrow window: what the person must know comes first.
      body:
        targets.length === 0
          ? noTarget
          : leftOut > 0
            ? t`${plural(leftOut, { one: "# page is left out: it has a custom activity, and rebuilding would remove its script.", other: "# pages are left out: they have a custom activity, and rebuilding would remove its script." })}`
            : reason,
      action: current && stale.page
        ? { label: t`Rebuild page`, icon: RefreshCw, onClick: () => rebuild.rebuild(targets), disabled: !!blocked, disabledReason: blocked }
        : { label: t`${plural(targets.length || outdated, { one: "Rebuild # page", other: "Rebuild # pages" })}`, icon: RefreshCw, onClick: () => rebuild.rebuild(targets), disabled: !!blocked, disabledReason: blocked },
      extras: nextId ? [{ key: "next", label: t`Next page`, icon: ArrowRight, onClick: () => stale.onSelectPage(nextId) }] : [],
      details: null,
      pages: [],
      items: 0,
      fresh: false,
    }
  }

  outcome ??= warning

  const [folded, setFolded] = useState(false)
  const floatRef = useRef<HTMLDivElement>(null)
  const key = outcome ? `${outcome.kind}|${outcome.title}` : ""
  useEffect(() => setFolded(false), [key])
  useEffect(() => {
    if (!outcome || folded) return
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (floatRef.current?.contains(target)) return
      if (target?.closest("[data-canvas-root],iframe,main")) setFolded(true)
    }
    window.addEventListener("pointerdown", onDown, true)
    return () => window.removeEventListener("pointerdown", onDown, true)
  }, [outcome, folded])

  if (false || !outcome) return null
  const n = outcome.pages.length
  const chipLabel =
    outcome.kind === "stale"
      ? t`${plural(Math.max(1, outdated), { one: "# out of date", other: "# out of date" })}`
      : outcome.kind === "partial" && n > 0
        ? t`${plural(n, { one: "# not built", other: "# not built" })}`
        : outcome.kind === "warning"
          ? outcome.title
          : outcome.kind === "partial"
            ? outcome.title
            : t`Not built`
  return (
    <div ref={floatRef} className="pointer-events-none absolute inset-x-0 top-(--canvas-float-top,3.5rem) z-20 flex justify-center px-[22px] *:pointer-events-auto">
      {folded ? (
        <OutcomeNotice outcome={outcome} shape="chip" hex={STORYBOARD_HEX} chipLabel={chipLabel} className="shadow-[0_10px_24px_-14px_rgba(0,0,0,0.45)]" />
      ) : (
        <OutcomeNotice outcome={outcome} shape="row" floating slim={false} hex={STORYBOARD_HEX} others={others + (failure && outdated > 0 ? 1 : 0)} className="w-[min(100%,860px)]" />
      )}
    </div>
  )
}
