import type { ReactNode } from "react"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { BookOpen, Plus } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { useVariant } from "@/components/app/lab/variants"
import type { PageAspect } from "@/components/app/screens/pipeline/shared/usePageAspect"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { ListToolbar } from "../shared/list/ListToolbar"
import { useListView } from "../shared/list/useListView"
import { ListPagesGrid } from "../shared/list/variants/ListPagesGrid"
import { ListPagesSwitch } from "../shared/list/variants/ListPagesSwitch"
import { StepActionButton } from "../shared/StepActionButton"
import { StepSearch } from "../shared/StepSearch"
import { SaveError, StepBody } from "../shared/ui"
import { GlossaryFilterEmpty } from "./GlossaryFilterEmpty"
import { NoMatches } from "../shared/list/NoMatches"
import { GlossaryTermRow, type GlossaryRowContext } from "./GlossaryTermRow"
import { SortMenu, type GlossarySort } from "./SortMenu"
import type { GlossaryFilter, GlossaryListResult } from "./glossaryList"
import type { GlossaryRow } from "./glossaryRows"
import { GlossaryFiltersInline } from "./variants/GlossaryFiltersInline"
import { GlossaryFiltersTray } from "./variants/GlossaryFiltersTray"
import { GlossaryPrunedTray } from "./variants/GlossaryPrunedTray"

export interface GlossaryOverviewProps {
  label: string
  hex: string
  meta: string
  top: ReactNode
  help: ReactNode
  list: GlossaryListResult
  search: string
  onSearch: (value: string) => void
  filter: GlossaryFilter
  onFilter: (value: GlossaryFilter) => void
  mineOnly: boolean
  onMineOnly: (value: boolean) => void
  sort: GlossarySort
  onSort: (value: GlossarySort) => void
  onClearFilters: () => void
  saveError: Error | null
  ctx: GlossaryRowContext
  expanded: ReadonlySet<string>
  onToggle: (key: string) => void
  flashKey: string | null
  addDisabledReason?: string
  onAdd: () => void
  navPages: readonly PipelinePage[]
  aspect: PageAspect
  rowsOn: (pageId: string) => GlossaryRow[]
  onOpenPage: (pageId: string) => void
  showRows: boolean
  onShowRows: () => void
}

export function GlossaryOverview(props: GlossaryOverviewProps) {
  const { t } = useLingui()
  const prunedMode = useVariant("pruned")
  const oneNoMatches = useVariant("failview") !== "current"
  const view = useListView("glossary")
  const { list, ctx, expanded, onToggle, flashKey } = props
  const byPage = view === "pages" && !props.showRows
  const toggleFor = (row: GlossaryRow) => (view === "cards" ? undefined : () => onToggle(row._key))
  const renderRow = (row: GlossaryRow) => (
    <GlossaryTermRow
      key={row._key}
      row={row}
      ctx={ctx}
      expanded={view === "cards" || expanded.has(row._key)}
      onToggle={toggleFor(row)}
      flash={flashKey === row._key}
    />
  )
  const searching = props.search.trim().length > 0

  return (
    <StepBody
      width="reading"
      title={getStageLabelI18n("glossary")}
      meta={props.meta}
      titleExtra={props.help}
      actions={
        <>
          {!byPage && (
            <StepSearch
              value={props.search}
              onChange={props.onSearch}
              placeholder={t`Search terms…`}
              ariaLabel={t`Search terms, definitions and variations`}
              matches={list.matches}
            />
          )}
          <StepActionButton look="header" icon={Plus} onClick={props.onAdd} disabled={!!props.addDisabledReason} disabledReason={props.addDisabledReason}>
            <Trans>Add term</Trans>
          </StepActionButton>
        </>
      }
    >
      {props.top}
      <ListToolbar
        left={
          byPage ? null : prunedMode === "tray" ? (
            <GlossaryFiltersTray
              counts={list.counts}
              filter={props.filter}
              onFilter={props.onFilter}
              mineOnly={props.mineOnly}
              onMineOnly={props.onMineOnly}
              hex={props.hex}
            />
          ) : (
            <GlossaryFiltersInline
              counts={list.counts}
              filter={props.filter}
              onFilter={props.onFilter}
              mineOnly={props.mineOnly}
              onMineOnly={props.onMineOnly}
              hex={props.hex}
            />
          )
        }
        right={
          byPage ? (
            <ListPagesSwitch label={t`All terms`} onClick={props.onShowRows} />
          ) : (
            <SortMenu value={props.sort} onChange={props.onSort} />
          )
        }
      />
      <SaveError error={props.saveError} />
      {byPage ? (
        <ListPagesGrid
          label={props.label}
          pages={props.navPages}
          aspect={props.aspect}
          onOpen={props.onOpenPage}
          cardOf={(page) => {
            const rows = props.rowsOn(page.pageId)
            return {
              stats: [{ key: "terms", icon: BookOpen, value: rows.length, label: t`${plural(rows.length, { one: "# term", other: "# terms" })}` }],
              preview: rows.slice(0, 2).map((row) => row.word).join(" · "),
            }
          }}
        />
      ) : list.main.length === 0 && list.tray.length === 0 && oneNoMatches ? (
        <NoMatches
          query={props.search}
          noun={t`terms`}
          total={list.counts.all}
          filtered={props.mineOnly || props.filter === "pruned"}
          reason={
            props.mineOnly
              ? t`You haven't added any terms.`
              : props.filter === "pruned"
                ? t`No pruned terms. Terms you prune stay out of the book and show up here.`
                : undefined
          }
          onClear={() => {
            props.onSearch("")
            props.onClearFilters()
          }}
        />
      ) : list.main.length === 0 && list.tray.length === 0 ? (
        <GlossaryFilterEmpty
          search={props.search}
          filter={props.filter}
          mineOnly={props.mineOnly}
          onClearSearch={() => props.onSearch("")}
          onClearFilters={props.onClearFilters}
        />
      ) : (
        <div className="flex flex-col gap-1.5">
          {list.main.map(renderRow)}
          {list.tray.length > 0 && (
            <GlossaryPrunedTray count={list.tray.length} forceOpen={searching}>
              {list.tray.map(renderRow)}
            </GlossaryPrunedTray>
          )}
        </div>
      )}
    </StepBody>
  )
}
