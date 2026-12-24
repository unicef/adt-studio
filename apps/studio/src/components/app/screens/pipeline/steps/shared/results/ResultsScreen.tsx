import { useCallback, type ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { PluginRailEmpty } from "@/components/app/screens/pipeline/plugins/PluginRailEmpty"
import { StepShell } from "../StepShell"
import type { StepProps } from "../types"
import { ResultsFrame } from "./ResultsFrame"
import { PageByPageHeader } from "../pagebypage/PageByPageHeader"
import { NotesButton } from "./ResultsStatusRow"
import { ResultsStatusRow } from "./ResultsStatusRow"
import { ResultsToolbar, ToolbarCount } from "./ResultsToolbar"
import { ResultList } from "./ResultList"
import { SaveStatusProvider } from "./SaveTick"
import { useResultSelection } from "./useResultSelection"
import type { StageResultsDef } from "./types"
import { DESK_COLUMNS } from "./layout"

// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const FULL_BODY = "px-0 [&>div]:h-full [&>div]:w-full"

/**
 * A stage's results screen (the Review desk): a list of rows with the selected item's pane beside it, in the
 * shared frame, status row and toolbar (results design §3, §4).
 */
export function ResultsScreen<T>({ stepProps, def }: { stepProps: StepProps; def: StageResultsDef<T> }) {
  const { t } = useLingui()
  const { label, plugin, pages, frame } = stepProps
  const items = def.items
  const keys = (items ?? []).map(def.keyOf)
  const selection = useResultSelection(label, plugin.slug, keys)
  const selected = items?.find((item) => def.keyOf(item) === selection.selectedKey) ?? null

  const focusPane = useCallback(() => {
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-results-pane] input, [data-results-pane] textarea, [data-results-pane] button")?.focus())
  }, [])

  // The one-row page-by-page header (board card 10, user 21 Dec: the new chrome on Accessibility check too).
  const notes = def.status.notes ?? []
  const header = (
    <PageByPageHeader
      slug={plugin.slug}
      title={def.title}
      count={def.count}
      chips={def.chips}
      help={def.help}
      search={def.search}
      actions={
        <>
          {notes.length > 0 && <NotesButton notes={notes} hex={def.hex} />}
          {def.actions}
        </>
      }
      rerun={def.rerun}
    />
  )
  const status = (
    <ResultsStatusRow
      look="notice"
      loading={items === null && !def.problem}
      label={label}
      slug={plugin.slug}
      hex={def.hex}
      activity={def.status.activity}
      oldVersion={def.status.oldVersion}
      outcome={def.status.outcome}
      line={def.status.line}
      streams={def.status.streams}
    />
  )
  // Only when it has something besides the count (the scope switch, a Type menu): the header holds the rest.
  const toolbar = (def.toolbarLeft || def.toolbarRight) && (
    <ResultsToolbar
      left={def.toolbarLeft}
      right={
        <>
          {def.toolbarRight}
          {def.toolbarCount && <ToolbarCount>{def.toolbarCount}</ToolbarCount>}
        </>
      }
    />
  )

  const empty = items !== null && items.length === 0 && def.noMatches
  const list = empty ? (
    <div className="absolute inset-0 overflow-y-auto pb-24">{def.noMatches}</div>
  ) : (
    <ResultList
      items={items}
      skeletonCount={def.skeletonCount}
      keyOf={def.keyOf}
      rowEm={def.rowEm}
      selectedKey={selection.selectedKey}
      selectOnMove
      onSelect={selection.select}
      onActivate={focusPane}
      renderItem={(item, state) => def.renderItem(item, { selected: state.selected })}
      renderSkeleton={def.renderSkeleton}
      ariaLabel={def.ariaLabel}
    />
  )

  // RV06: the columns never depend on the item count (the boot skeleton can't know it, so a count-based width
  // moved the list once the data arrived).
  const pane: ReactNode = selected ? def.renderPane(selected) : items === null ? <PaneSkeleton /> : null
  const content = def.problem ? (
    <div className="h-full overflow-y-auto pt-4 pb-24">{def.problem}</div>
  ) : (
    <div className="grid h-full min-h-0 gap-3" style={{ gridTemplateColumns: DESK_COLUMNS }}>
      <div className="relative min-h-0 min-w-0">{list}</div>
      <div data-results-pane="" role="region" aria-label={t`Selected item`} className="min-h-0 min-w-0 pb-24">
        {pane}
      </div>
    </div>
  )

  return (
    <StepShell
      {...stepProps}
      chips={[]}
      railEmpty
      bodyViewportClassName={FULL_BODY}
      rail={<PluginRailEmpty hex={plugin.hex} title={getStageLabelI18n(plugin.slug)} pageCount={pages.length} sectionCount={frame.sectionCount} />}
    >
      <SaveStatusProvider>
        <ResultsFrame oneRow hex={def.hex} header={header} status={status} toolbar={toolbar || undefined}>
          {content}
        </ResultsFrame>
      </SaveStatusProvider>
    </StepShell>
  )
}

/** Pane placeholder while nothing is selected or the list is loading. */
export function PaneSkeleton() {
  return (
    <div data-skeleton="results-pane" aria-hidden className="flex size-full flex-col gap-3 rounded-xl border bg-card p-4">
      <span className="h-3 w-28 rounded bg-muted-foreground/20 motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />
      <span className="h-9 w-full rounded-lg bg-muted motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />
      <span className="h-20 w-full rounded-lg bg-muted motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />
    </div>
  )
}
