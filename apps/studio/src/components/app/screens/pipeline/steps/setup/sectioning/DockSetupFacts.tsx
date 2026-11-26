import { useMemo } from "react"
import { useParams } from "@tanstack/react-router"
import { useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { Check, Loader2 } from "lucide-react"
import { useVariant } from "@/components/app/lab/variants"
import { cn } from "@/lib/utils"
import { usePipelineState, type DockItem } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { useCheckStore } from "../checkStore"

/**
 * The dock's Setup sheet facts under lab `setupux` a/b (extract-sectioning design §2.8), from data the dock already
 * has: pages read, parts, and the checks that cost nothing to count (pages read from their picture, pages with every
 * part left out or no parts, minus what the person already decided). Left-out pictures and spreads are not counted
 * here: they need every page's detail, which the dock never loads (the stage screens count them).
 */
export function useSetupDockFacts() {
  const { label = "" } = useParams({ strict: false }) as { label?: string }
  const active = useVariant("setupux") !== "current"
  const { pages } = usePipelineState(label)
  const { checks } = useCheckStore(label)
  return useMemo(() => {
    const textOk = new Set(checks.textOk)
    const leftOut = new Set(checks.pagesLeftOut)
    const sectioned = pages.some((page) => page.sectionCount > 0)
    const parts = pages.reduce((sum, page) => sum + page.sectionCount, 0)
    const textOpen = pages.filter((page) => !!page.extractionWarning && !textOk.has(page.pageId)).length
    const partsOpen = sectioned
      ? pages.filter((page) => (page.sectionCount === 0 || (page.sections.length > 0 && page.sections.every((section) => section.isPruned))) && !leftOut.has(page.pageId)).length
      : 0
    return { active, pages: pages.length, parts, sectioned, extractOpen: textOpen, sectioningOpen: partsOpen, open: textOpen + partsOpen }
  }, [active, pages, checks])
}

/** `Extract · Done · 11 pages read · 4 to check` / `Sectioning · Done · 12 parts` (design §2.8). */
export function SetupDockStatus({ item }: { item: DockItem }) {
  const { t } = useLingui()
  const facts = useSetupDockFacts()
  const running = item.state === "running" || item.state === "queued"
  const word = running ? t`Running` : item.state === "error" ? t`Needs attention` : item.state === "done" ? t`Done` : t`Not done yet`
  const open = item.slug === "extract" ? facts.extractOpen : facts.sectioningOpen
  const fact =
    item.state !== "done"
      ? null
      : item.slug === "extract"
        ? t`${plural(facts.pages, { one: "# page read", other: "# pages read" })}`
        : facts.sectioned
          ? t`${plural(facts.parts, { one: "# part", other: "# parts" })}`
          : null
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-zinc-500 dark:text-zinc-400">
      {running ? (
        <Loader2 aria-hidden className="size-3 shrink-0 animate-spin motion-reduce:animate-none" />
      ) : (
        <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", item.state === "error" ? "bg-red-500" : item.state === "done" ? "bg-emerald-500" : "bg-zinc-300 dark:bg-zinc-600")} />
      )}
      <span className={cn(item.state === "error" && "text-red-700 dark:text-red-300", running && "text-sky-700 dark:text-sky-300")}>{word}</span>
      {fact && <span className="truncate">· {fact}</span>}
      {item.state === "done" && open > 0 && (
        <span className="shrink-0 font-semibold text-amber-700 dark:text-amber-300">· {t`${plural(open, { one: "# to check", other: "# to check" })}`}</span>
      )}
    </span>
  )
}

/** The Setup tile's mark (design §2.8): an amber count while checks are open, a green tick when none. */
export function SetupTileMark({ done }: { done: boolean }) {
  const { t } = useLingui()
  const facts = useSetupDockFacts()
  if (!facts.active) return null
  if (facts.open > 0)
    return (
      <span
        aria-label={t`${plural(facts.open, { one: "# to check", other: "# to check" })}`}
        className="pointer-events-none absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-[#f59e0b] px-1 font-mono text-[10px] font-bold text-white ring-2 ring-[var(--dock-surface)] dark:bg-[#fbbf24] dark:text-[#1b1b20]"
      >
        {facts.open}
      </span>
    )
  if (!done) return null
  return (
    <span aria-hidden className="pointer-events-none absolute -top-1 -right-1 grid size-4 place-items-center rounded-full bg-emerald-500 text-white ring-2 ring-[var(--dock-surface)]">
      <Check className="size-2.5" strokeWidth={3} />
    </span>
  )
}
