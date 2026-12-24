import { useCallback, useDeferredValue, useMemo, useState, type ReactNode } from "react"
import { RefreshCw } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { OutputStatus } from "@adt/types"
import type { EasyReadEntry } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { useStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import type { StepProps } from "../../shared/types"
import type { StageSurface } from "../../shared/useStageSurface"
import { NoMatches } from "../../shared/list/NoMatches"
import { matchesQuery } from "../../shared/list/useListSearch"
import { BookPageScreen, type BookPageGroup, type PageItem } from "../../shared/bookpage/BookPageScreen"
import { reasonOf, useReasonWords, type ItemStateCopy } from "../../shared/bookpage/ItemState"
import type { NeedYouCopy } from "../../shared/bookpage/NeedYou"
import { marksOf } from "../../shared/bookpage/pageMarks"
import { ResultsStatusRow } from "../../shared/results/ResultsStatusRow"
import { HeaderButton } from "../../shared/pagebypage/headerFold"
import { usePageByPageHelp } from "../../shared/pagebypage/help"
import { useReportSave } from "../../shared/results/SaveTick"
import { useEasyRead } from "../../shared/queries"
import type { EasyReadBlockKey, EasyReadEdits } from "../useEasyReadEdits"
import { outputKey, useStageReview } from "../../shared/review/useStageReview"
import { EasyReadRow, type EasyReadItem } from "./EasyReadRow"
import { usePageWords } from "../../shared/list/pageWords"

type EasyReadFilter = "all" | "edited"

/** A text that several pages use has a row on each: the key has its page. */
const keyOf = (pageId: string, id: string) => `${pageId}|${id}`

/**
 * Easy Read around the book page (results look A, 23 Dec): the pages with what they need in words, the built page, and
 * the page's texts with their Easy Read version edited in place.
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
  const pageWords = usePageWords()
  const pageByPageHelp = usePageByPageHelp("easy-read")
  useReportSave({ saving: edits.saving, saveError: edits.saveError, lastChange: edits.lastChange, retry: () => void edits.save() })
  const live = useEasyRead(label).data?.live === true
  const running = useStageActivity("easy-read").isActive
  const [filter, setFilter] = useState<EasyReadFilter>("all")
  const [search, setSearch] = useState("")
  const query = useDeferredValue(search).trim()
  const [lastId, setLastId] = useState<string | null>(null)
  const written = useMemo(() => new Set(edits.blocks.flatMap((block) => block.entries.map((entry) => entry.easyReadId))), [edits.blocks])
  const hasRow = useCallback((output: OutputStatus) => written.has(output.identity.id) || isUnwritten(output), [written])
  const review = useStageReview(label, "easy-read", { shows: hasRow })
  const { byKey, isWriting } = review

  // Every page with texts, in book order, its texts joined across its sections, then the ones no run has written yet.
  const book = useMemo(() => {
    const byPage = new Map<string, Map<string, EasyReadItem>>()
    const blockOf = new Map<string, EasyReadBlockKey>()
    const sectionsOf = new Map<string, Set<string>>()
    const add = (pageId: string, item: EasyReadItem) => {
      const items = byPage.get(pageId) ?? new Map<string, EasyReadItem>()
      if (!items.has(item.id)) items.set(item.id, item)
      byPage.set(pageId, items)
    }
    for (const block of edits.blocks)
      for (const entry of block.entries) sectionsOf.set(entry.easyReadId, (sectionsOf.get(entry.easyReadId) ?? new Set()).add(`${block.pageId}:${block.sectionId}`))
    for (const block of edits.blocks)
      for (const entry of block.entries) {
        if (!blockOf.has(entry.easyReadId)) blockOf.set(entry.easyReadId, block)
        add(block.pageId, itemOf(entry, (sectionsOf.get(entry.easyReadId)?.size ?? 0) > 1))
      }
    for (const output of byKey.values()) {
      const { id } = output.identity
      if (written.has(id) || !isUnwritten(output)) continue
      const item = { id, sourceId: id.replace(/_easy_read$/, ""), original: output.sourceText ?? "", text: "", edited: false, shared: false, unwritten: true }
      for (const pageId of output.pageIds) add(pageId, item)
    }
    const list = pages.flatMap((page) => {
      const items = [...(byPage.get(page.pageId)?.values() ?? [])]
      return items.length > 0 ? [{ page, items }] : []
    })
    return { list, blockOf, total: list.reduce((sum, { items }) => sum + items.length, 0), edited: list.reduce((sum, { items }) => sum + items.filter((item) => item.edited).length, 0) }
  }, [edits.blocks, pages, byKey, written])

  const reasonWords = useReasonWords({ missing: t`Not written` })
  const reasonOfItem = (item: EasyReadItem) => reasonOf(byKey.get(outputKey("easy-read", item.id)), item.text.trim() === "")
  const writing = t`Writing…`
  const isFailed = surface.marks.isFailed

  const groupsOf = (keep: (item: EasyReadItem) => boolean): BookPageGroup[] =>
    book.list.flatMap(({ page, items: pageItems }) => {
      const items = pageItems.filter(keep).map((item): PageItem => {
        const output = byKey.get(outputKey("easy-read", item.id))
        const reason = reasonOfItem(item)
        return {
          key: keyOf(page.pageId, item.id),
          placeId: item.sourceId,
          need: !reason || !output
            ? null
            : { text: item.original, mark: isWriting(output) || (running && reason === "missing") ? { kind: "busy", words: writing } : { kind: reason === "missing" ? "missing" : "check", words: reasonWords(reason) } },
        }
      })
      if (items.length === 0) return []
      const number = page.pageNumber
      return [
        {
          key: page.pageId,
          page,
          title: pageWords.page(page),
          short: String(number),
          sub: t`${plural(items.length, { one: "# text", other: "# texts" })}`,
          marks: [
            ...(isFailed(page.pageId) ? [{ kind: "failed" as const, words: t`Couldn't write` }] : []),
            ...marksOf(items, {
              check: (count) => t`${plural(count, { one: "# to check", other: "# to check" })}`,
              missing: (count) => t`${plural(count, { one: "# not written", other: "# not written" })}`,
              busy: () => writing,
            }),
          ],
          items,
        },
      ]
    })
  const allGroups = loading ? [] : groupsOf(() => true)
  const groups = loading ? null : !query && filter === "all" ? allGroups : groupsOf((item) => (filter === "all" || item.edited) && (!query || matchesQuery([item.original, item.text], query)))
  // A text that several pages use is one text to check, and Update writes it once.
  const listed = new Set<string>()
  const needs = allGroups.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      const id = item.key.slice(group.key.length + 1)
      if (!item.need || listed.has(id)) return false
      listed.add(id)
      return true
    }),
  }))
  const shownTexts = groups?.reduce((sum, group) => sum + group.items.length, 0) ?? 0
  const shownPages = groups?.length ?? 0

  const { updateEntry, lastChange, save: saveEdits } = edits
  const { blockOf } = book
  const onText = useCallback(
    (id: string, text: string) => {
      const block = blockOf.get(id)
      if (!block) return
      setLastId(id)
      updateEntry({ pageId: block.pageId, sectionId: block.sectionId, sectionIndex: block.sectionIndex }, id, text)
    },
    [blockOf, updateEntry],
  )
  const onUndo = useCallback(() => {
    lastChange?.undo()
    setLastId(null)
  }, [lastChange])
  const retrySave = useCallback(() => void saveEdits(), [saveEdits])
  // A failed save keeps its edits pending: the row says Not saved, not Saving….
  const failedNow = !edits.saving && edits.saveError !== null
  const savingNow = edits.saving || (edits.editedKeys.size > 0 && !failedNow)
  const saveOf = (id: string) => (lastId !== id ? undefined : failedNow ? "failed" : savingNow ? "saving" : lastChange ? "saved" : undefined)
  const locked = surface.locked || live

  const again = t`Write again`
  const copy: NeedYouCopy = {
    title: t`${plural(listed.size, { one: "# text needs you", other: "# texts need you" })}`,
    updating: (count) => t`${plural(count, { one: "Writing # text…", other: "Writing # texts…" })}`,
    updated: (count) => t`${plural(count, { one: "# text was written.", other: "# texts were written." })}`,
    replaceTitle: (count) => t`${plural(count, { one: "Replace your edit with a new text?", other: "Replace your # edits with new texts?" })}`,
    again,
  }
  const wordsFor = (item: EasyReadItem): ItemStateCopy => {
    const reason = reasonOfItem(item)
    return { reason: reason ? reasonWords(reason) : "", make: t`Write`, again, replaceBody: t`A new text replaces what you wrote.` }
  }
  const showAll = useCallback(() => {
    setSearch("")
    setFilter("all")
  }, [])

  const renderItem = (key: string, selected: boolean, select: (key: string) => void) => {
    const [pageId, id] = key.split("|")
    const items = book.list.find((entry) => entry.page.pageId === pageId)?.items ?? []
    const index = items.findIndex((item) => item.id === id)
    if (index < 0) return null
    const item = items[index]
    return (
      <EasyReadRow
        key={key}
        label={label}
        rowKey={key}
        item={item}
        index={index + 1}
        count={items.length}
        selected={selected}
        onSelect={select}
        output={byKey.get(outputKey("easy-read", id))}
        review={review}
        words={wordsFor(item)}
        save={saveOf(id)}
        onText={onText}
        onUndo={onUndo}
        onRetry={retrySave}
        locked={locked}
        lockedReason={t`Wait for ${getStageLabelI18n("easy-read")} to finish.`}
        writeMissing={{ run: surface.retry.run, disabled: !surface.retry.canRun, reason: surface.retry.reason ?? undefined }}
      />
    )
  }

  return (
    <BookPageScreen
      stepProps={stepProps}
      def={{
        stage: "easy-read",
        scope: "book",
        header: {
          title: getStageLabelI18n("easy-read"),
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
            <HeaderButton main icon={RefreshCw} tip={again} onClick={surface.retry.run} disabled={!surface.retry.canRun}>
              <Trans>Write again</Trans>
            </HeaderButton>
          ),
          after: versionPicker,
        },
        notice: <ResultsStatusRow look="notice" loading={loading} label={label} slug={plugin.slug} hex={plugin.hex} streams={live} outcome={{ pages, retry: surface.retry }} />,
        groups,
        needs,
        summary: loading ? null : t`${plural(shownPages, { one: "# page", other: "# pages" })} · ${plural(shownTexts, { one: "# text", other: "# texts" })}`,
        listLabel: t`Pages with Easy Read text`,
        onShowAll: showAll,
        review,
        copy,
        incomplete: book.list.some(({ items }) => items.some((item) => reasonOfItem(item) === "missing")),
        renderItem,
        empty: (
          <NoMatches
            query={search}
            noun={t`texts`}
            total={book.total}
            filtered={filter !== "all"}
            reason={filter === "edited" ? t`You haven't edited any Easy Read text yet.` : undefined}
            onClear={showAll}
          />
        ),
        noPage: null,
        extra: surface.dialogs,
      }}
    />
  )
}

/** No run has written it yet, and the page has a text to write it from. */
const isUnwritten = (output: OutputStatus) => output.missing && !!output.sourceText?.trim()

function itemOf(entry: EasyReadEntry, shared: boolean): EasyReadItem {
  return { id: entry.easyReadId, sourceId: entry.sourceId, original: entry.originalText, text: entry.text, edited: entry.source === "manual", shared }
}
