import { useEffect, useRef, useState } from "react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { ArrowRight, FileText, Play, RefreshCw, RotateCcw, SkipForward, TriangleAlert, Undo2 } from "lucide-react"
import { STORYBOARD_HEX } from "@/components/app/screens/pipeline/shared/plugins"
import { wouldLoseActivity } from "@/components/app/screens/pipeline/canvas/editing/sectioningDraft"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import type { StaleNotice } from "@/components/app/screens/pipeline/canvas/stale/useStaleNotice"
import type { PageRetry } from "@/components/app/screens/pipeline/runs/usePageRetry"
import type { StageRerun } from "@/components/app/screens/pipeline/runs/useStageRerun"
import { OutcomeNotice } from "./OutcomeNotice"
import { useCanvasEditing } from "@/components/app/screens/pipeline/canvas/editing/CanvasEditing"
import { useBookRun } from "@/hooks/use-book-run"
import { unbuiltPages } from "@/components/app/screens/pipeline/runs/usePageRetry"
import { useStageOutcome } from "./useStageOutcome"
import type { StageOutcome } from "./outcome"
import { sourceOwnerGroups } from "@/components/pipeline/stages/storyboard/components/source-owner-links"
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
  const { t, i18n } = useLingui()
  const pageWords = usePageWords()
  const { outrun, discard } = useCanvasEditing()
  const { sourceUpdateStages = [], storyboardSourceDifferences = [], skippedPageIds, stageState } = useBookRun()
  const running = ["running", "queued"].includes(stageState("storyboard"))
  const missing = running ? [] : unbuiltPages(pages, skippedPageIds).filter((each) => !stale.rebuild.rebuilding.has(each.pageId))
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

  const plain = { slug: "storyboard", kind: "stale", tone: "attention", action: null, extras: [], details: null, pages: [], items: 0, fresh: false } as const
  const missingHere = !!page && missing.some((each) => each.pageId === page.pageId)

  let outcome: StageOutcome | null = null
  if (outrun) {
    outcome = {
      ...plain,
      extras: [],
      pages: [],
      icon: TriangleAlert,
      title: t`The saved content changed`,
      body: t`Your changes are kept, but can't be saved over it. Discard them to see the page as it is now.`,
      action: { label: t`Discard my changes`, icon: Undo2, onClick: discard },
    }
  } else if (failure && pageFailed && page) {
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
  } else if (missing.length > 0 && (missingHere || (outdated === 0 && !stale.pageOutdated))) {
    const at = pages.findIndex((each) => each.pageId === page?.pageId)
    const next = [...missing.filter((each) => pages.indexOf(each) > at), ...missing].find((each) => each.pageId !== page?.pageId)
    const count = missing.length
    outcome = {
      ...plain,
      pages: [],
      icon: FileText,
      title: t`${plural(count, { one: "# page has no Storyboard yet", other: "# pages have no Storyboard yet" })}`,
      body: t`The pages you have are kept.`,
      action: {
        label: t`${plural(count, { one: "Build # page", other: "Build # pages" })}`,
        icon: Play,
        onClick: () => rebuild.rebuild(missing.map((each) => each.pageId)),
        disabled: !!rebuild.disabledReason,
        disabledReason: rebuild.disabledReason ?? undefined,
      },
      extras: next ? [{ key: "next", label: t`Next page`, icon: ArrowRight, onClick: () => stale.onSelectPage(next.pageId) }] : [],
    }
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

  if (!outcome && !running && sourceUpdateStages.includes("storyboard")) {
    // Develop's notice names each section whose source changed: here the ones on the open page, and the next page with any.
    const groups = sourceOwnerGroups(storyboardSourceDifferences, [...pages])
    const here = groups.find((group) => group.pageId === page?.pageId)
    const sections = here?.owners.flatMap(({ location }) => (location?.pageId === page?.pageId && location ? [location.sectionIndex + 1] : [])) ?? []
    const at = pages.findIndex((each) => each.pageId === page?.pageId)
    const changed = pages.filter((each) => each.pageId !== page?.pageId && groups.some((group) => group.pageId === each.pageId))
    const next = changed.find((each) => pages.indexOf(each) > at) ?? changed[0]
    const where = next ? pageWords.pageInText(next) : ""
    const count = groups.length
    const list = new Intl.ListFormat(i18n.locale, { type: "conjunction" }).format(sections.map(String))
    outcome = {
      ...plain,
      extras: next ? [{ key: "next", label: t`Open ${where}`, icon: ArrowRight, onClick: () => stale.onSelectPage(next.pageId) }] : [],
      pages: [],
      icon: RefreshCw,
      title: count > 0 ? t`${plural(count, { one: "The source of # page changed after it was built", other: "The source of # pages changed after they were built" })}` : t`The source changed after some pages were built`,
      body: sections.length > 0
        ? t`${plural(sections.length, { one: `On this page: section ${list}. The pages you have are kept and still work.`, other: `On this page: sections ${list}. The pages you have are kept and still work.` })}`
        : here
          ? t`This page is one of them. The pages you have are kept and still work.`
          : t`The pages you have are kept and still work.`,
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

  // Kept when there is nothing to say: the element toolbar watches its size to stay clear of it.
  if (!outcome) return <div data-canvas-notice="" className="absolute" />
  const n = outcome.pages.length
  const chipLabel =
    outcome.kind === "stale" && outcome.icon !== RefreshCw
      ? outcome.title
      : outcome.kind === "stale" && outdated > 0
      ? t`${plural(Math.max(1, outdated), { one: "# out of date", other: "# out of date" })}`
      : outcome.kind === "partial" && n > 0
        ? t`${plural(n, { one: "# not built", other: "# not built" })}`
        : outcome.kind === "warning"
          ? outcome.title
          : outcome.kind === "partial" || outcome.kind === "stale"
            ? outcome.title
            : t`Not built`
  return (
    <div ref={floatRef} data-canvas-notice="" className="pointer-events-none absolute inset-x-0 top-14 z-20 flex justify-center px-[22px] *:pointer-events-auto">
      {folded ? (
        <OutcomeNotice outcome={outcome} shape="chip" hex={STORYBOARD_HEX} chipLabel={chipLabel} className="shadow-[0_10px_24px_-14px_rgba(0,0,0,0.45)]" />
      ) : (
        <OutcomeNotice outcome={outcome} shape="row" floating slim={false} hex={STORYBOARD_HEX} others={others + (failure && outdated > 0 ? 1 : 0)} className="w-[min(100%,860px)]" />
      )}
    </div>
  )
}
