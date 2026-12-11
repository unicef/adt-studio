import { useCallback, useDeferredValue, useMemo, useState, type ReactNode } from "react"
import { RefreshCw } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { EasyReadEntry } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import type { StepProps } from "../../shared/types"
import type { StageSurface } from "../../shared/useStageSurface"
import { NoMatches } from "../../shared/list/NoMatches"
import { matchesQuery } from "../../shared/list/useListSearch"
import { PageByPageScreen } from "../../shared/pagebypage/PageByPageScreen"
import { type PageListEntry } from "../../shared/pagebypage/PageList"
import { PageThumb } from "../../shared/pagebypage/PageThumb"
import { ResultsStatusRow } from "../../shared/results/ResultsStatusRow"
import { HeaderButton } from "../../shared/pagebypage/headerFold"
import { usePageByPageHelp } from "../../shared/pagebypage/help"
import { useReportSave } from "../../shared/results/SaveTick"
import { useEasyRead } from "../../shared/queries"
import type { EasyReadEdits } from "../useEasyReadEdits"
import { EasyReadGroupsSkeleton } from "./EasyReadSkeleton"
import { EasyReadPageGroup, type EasyReadGroupPage } from "./EasyReadPageGroup"

type EasyReadFilter = "all" | "edited"

function ReportSave({ edits }: { edits: EasyReadEdits }) {
  useReportSave({ saving: edits.saving, saveError: edits.saveError, lastChange: edits.lastChange, retry: () => void edits.save() })
  return null
}

/**
 * Easy Read, page by page (results figma 10792:3617): the page list beside every page's texts, each one a
 * wide card with the original on the left and the always-editable Easy Read version on the right.
 */
export function EasyReadPageByPage({
  stepProps,
  loading,
  edits,
  surface,
  versionPicker,
}: {
  stepProps: StepProps
  loading: boolean
  edits: EasyReadEdits
  surface: StageSurface
  versionPicker: ReactNode
}) {
  const { label, plugin, pages } = stepProps
  const { t } = useLingui()
  const pageByPageHelp = usePageByPageHelp("easy-read")
  const live = useEasyRead(label).data?.live === true
  const [filter, setFilter] = useState<EasyReadFilter>("all")
  const [search, setSearch] = useState("")
  const query = useDeferredValue(search).trim()
  const [lastKey, setLastKey] = useState<string | null>(null)

  // Every page with texts, in book order, its texts flattened across its sections.
  const book = useMemo(() => {
    const byPage = new Map<string, EasyReadEntry[]>()
    for (const block of edits.blocks) {
      const list = byPage.get(block.pageId) ?? []
      list.push(...block.entries)
      byPage.set(block.pageId, list)
    }
    let total = 0
    let edited = 0
    const list = pages
      .filter((page) => byPage.has(page.pageId))
      .map((page) => {
        const entries = byPage.get(page.pageId) ?? []
        total += entries.length
        edited += entries.filter((entry) => entry.source === "manual").length
        return {
          pageId: page.pageId,
          pageNumber: page.pageNumber,
          hasPicture: page.imageCount > 0,
          entries,
          numberOf: new Map(entries.map((entry, index) => [entry.easyReadId, index + 1])),
        }
      })
    return { list, total, edited }
  }, [edits.blocks, pages])

  const shown = useMemo<EasyReadGroupPage[]>(
    () =>
      book.list
        .map((page) => ({
          ...page,
          total: page.entries.length,
          entries: page.entries.filter((entry) => (filter === "all" || entry.source === "manual") && (!query || matchesQuery([entry.originalText, entry.text], query))),
        }))
        .filter((page) => page.entries.length > 0),
    [book.list, filter, query],
  )
  const isFailed = surface.marks.isFailed
  const shownTexts = useMemo(() => shown.reduce((sum, page) => sum + page.entries.length, 0), [shown])

  const entries = useMemo<PageListEntry[] | null>(
    () =>
      loading
        ? null
        : shown.map((page) => ({
            key: page.pageId,
            title: <Trans>Page {page.pageNumber}</Trans>,
            sub: t`${plural(page.entries.length, { one: "# text", other: "# texts" })}`,
            thumb: <PageThumb label={label} pageId={page.pageId} hasPicture={page.hasPicture} />,
            short: String(page.pageNumber),
            goLabel: t`Go to page ${page.pageNumber}`,
            ...(isFailed(page.pageId) ? { status: "failed" as const, statusLabel: t`Couldn't write this page` } : {}),
            edited: page.entries.some((entry) => entry.source === "manual"),
          })),
    [loading, shown, label, isFailed, t],
  )

  const { updateEntry, lastChange } = edits
  const onText = useCallback(
    (entry: EasyReadEntry, text: string) => {
      setLastKey(entry.easyReadId)
      updateEntry({ pageId: entry.pageId, sectionId: entry.sectionId, sectionIndex: entry.sectionIndex }, entry.easyReadId, text)
    },
    [updateEntry],
  )
  const onUndo = useCallback(() => {
    lastChange?.undo()
    setLastKey(null)
  }, [lastChange])
  // A failed save keeps its edits pending: the card says Not saved, not Saving….
  const failedNow = !edits.saving && edits.saveError !== null
  const savingNow = edits.saving || (edits.editedKeys.size > 0 && !failedNow)
  const saveEdits = edits.save
  const retrySave = useCallback(() => void saveEdits(), [saveEdits])
  const lockedReason = t`Wait for ${getStageLabelI18n("easy-read")} to finish.`


  let body: ReactNode
  if (loading) body = <EasyReadGroupsSkeleton />
  else if (shown.length === 0)
    body = (
      <NoMatches
        query={search}
        noun={t`texts`}
        total={book.total}
        filtered={filter !== "all"}
        reason={filter === "edited" ? t`You haven't edited any Easy Read text yet.` : undefined}
        onClear={() => {
          setSearch("")
          setFilter("all")
        }}
      />
    )
  else
    body = shown.map((page) => (
      <EasyReadPageGroup
        key={page.pageId}
        label={label}
        page={page}
        locked={surface.locked || live}
        lockedReason={lockedReason}
        lastKey={lastKey}
        savingNow={savingNow}
        failedNow={failedNow}
        onRetry={retrySave}
        canUndo={!!lastChange}
        onText={onText}
        onUndo={onUndo}
      />
    ))

  return (
    <>
      <ReportSave edits={edits} />
      <PageByPageScreen
        stepProps={stepProps}
        def={{
          title: getStageLabelI18n("easy-read"),
          count: loading ? undefined : t`${plural(book.total, { one: "# text", other: "# texts" })}`,
          help: pageByPageHelp,
          search: {
            value: search,
            onChange: setSearch,
            placeholder: t`Search original or Easy Read text`,
            matches: query ? { shown: shownTexts, total: book.total } : undefined,
          },
          searchWidth: 280,
          chips: {
            options: [{ value: "edited" as const, label: t`Edited by you`, count: loading ? undefined : book.edited }],
            value: filter === "all" ? null : filter,
            onChange: (next) => setFilter(next ?? "all"),
            ariaLabel: t`Show texts`,
          },
          rerun: (
            <HeaderButton main icon={RefreshCw} tip={t`Write again`} onClick={surface.retry.run} disabled={!surface.retry.canRun}>
              <Trans>Write again</Trans>
            </HeaderButton>
          ),
          after: versionPicker,
          notice: <ResultsStatusRow look="notice" loading={loading} label={label} slug={plugin.slug} hex={plugin.hex} streams={live} outcome={{ pages, retry: surface.retry }} />,
          entries,
          listCount: shown.length,
          listLegendLabels: { failed: t`Couldn't write` },
          listLabel: t`Pages with Easy Read text`,
          children: body,
          extra: surface.dialogs,
        }}
      />
    </>
  )
}
