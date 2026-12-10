import { useCallback, useMemo } from "react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { useParams } from "@tanstack/react-router"
import { usePageAspect } from "@/components/app/screens/pipeline/shared/usePageAspect"
import { usePipelineState } from "@/components/app/screens/pipeline/shared/usePipelineState"
import type { RailEntry as StepRailEntry } from "@/components/app/screens/pipeline/steps/shared/ui"
import { Rail } from "./Rail"
import type { RailEntry } from "./railModel"

/** The head title per stage (left-rail design §2.11). */
function useStageRailTitle(slug: string): string {
  const { t } = useLingui()
  switch (slug) {
    case "captions":
      return t`Pictures by page`
    case "glossary":
      return t`Words by page`
    case "quizzes":
      return t`Questions by page`
    case "toc":
      return t`Entries by page`
    case "sectioning":
      return t`Parts by page`
    case "easy-read":
      return t`Blocks by page`
    case "sign-language":
      return t`Videos by page`
    case "translate":
    case "speech":
      return t`Languages`
    case "validation":
      return t`Checks`
    default:
      return t`Pages`
  }
}

/** The count as words, for the row's name ("3 pictures"). */
export function useCountLabel(slug: string): (count: number) => string | undefined {
  const { t } = useLingui()
  return useCallback(
    (count: number) => {
      switch (slug) {
        case "captions":
        case "extract":
          return t`${plural(count, { one: "# picture", other: "# pictures" })}`
        case "glossary":
          return t`${plural(count, { one: "# word", other: "# words" })}`
        case "quizzes":
          return t`${plural(count, { one: "# question", other: "# questions" })}`
        case "toc":
          return t`${plural(count, { one: "# entry", other: "# entries" })}`
        case "sectioning":
          return t`${plural(count, { one: "# part", other: "# parts" })}`
        case "easy-read":
          return t`${plural(count, { one: "# block", other: "# blocks" })}`
        case "sign-language":
          return t`${plural(count, { one: "# video", other: "# videos" })}`
        default:
          return undefined
      }
    },
    [slug, t],
  )
}

/**
 * A stage's rail, from the entries the stage already builds for `StepRail` (left-rail design
 * §2.1): the "All pages" first row goes (it is not a page), thumbnails become page data the rail draws at its own
 * size, failures become the `failed` state, and left-out pages are read from the pipeline state.
 */
export function StageRail({
  hex,
  entries,
  activeKey,
  onSelect,
}: {
  hex: string
  entries: StepRailEntry[]
  activeKey?: string | null
  onSelect?: (key: string | null) => void
}) {
  const { label = "", step = "" } = useParams({ strict: false }) as { label?: string; step?: string }
  const { pages } = usePipelineState(label)
  const aspect = usePageAspect(label, pages)
  const title = useStageRailTitle(step)
  const countLabel = useCountLabel(step)

  const rows = useMemo<RailEntry[]>(() => {
    const byId = new Map(pages.map((page) => [page.pageId, page]))
    const byNumber = new Map(pages.map((page) => [page.pageNumber, page]))
    return entries
      .filter((entry) => entry.key)
      .map((entry) => {
        if (entry.caption) return { key: entry.key as string, kind: "caption", title: entry.title, count: entry.count, check: entry.check } satisfies RailEntry
        const page = (entry.key && byId.get(entry.key)) || (entry.pageNumber != null ? byNumber.get(entry.pageNumber) : undefined)
        const isPage = !!page && (!!entry.thumb || entry.key === page.pageId)
        return {
          key: entry.key as string,
          kind: isPage ? "page" : "item",
          title: entry.title,
          pageNumber: entry.pageNumber,
          thumb: isPage && page ? { pageId: page.pageId, sectionIndex: null } : undefined,
          text: (entry.subtitle || entry.searchText || "").replace(/\n/g, " ") || undefined,
          searchText: [entry.searchText, entry.subtitle].filter(Boolean).join(" "),
          count: entry.hideCount ? undefined : entry.count,
          countLabel: countLabel(entry.count),
          state: entry.failed ? "failed" : undefined,
          leftOut: entry.leftOut ?? (isPage && page ? page.isDiscarded : false),
          check: entry.check,
          dim: entry.dim,
          meta: entry.meta,
        } satisfies RailEntry
      })
  }, [entries, pages, countLabel])

  return (
    <Rail
      form="shell"
      label={label}
      slug={step}
      title={title}
      hex={hex}
      entries={rows}
      expectedCount={rows.length}
      selectedKey={activeKey || null}
      onSelect={(key) => onSelect?.(key)}
      onEnter={(key) => {
        onSelect?.(key)
        requestAnimationFrame(() => document.querySelector<HTMLElement>("#pipeline-canvas input, #pipeline-canvas textarea, #pipeline-canvas button")?.focus())
      }}
      onEscape={() => onSelect?.(null)}
      ratio={aspect.ratio}
    />
  )
}

/** The stage rail while its data loads: the real chrome (head, disabled search, `All`), skeleton rows of the row box. */
export function StageRailLoading({ slug, hex, label, expectedCount, ratio }: { slug: string; hex: string; label: string; expectedCount?: number; ratio: number }) {
  const title = useStageRailTitle(slug)
  return <Rail form="shell" label={label} slug={slug} title={title} hex={hex} entries={null} expectedCount={expectedCount} selectedKey={null} onSelect={() => {}} ratio={ratio} />
}
