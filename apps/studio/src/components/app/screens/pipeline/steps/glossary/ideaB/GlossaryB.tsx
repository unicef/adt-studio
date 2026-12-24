import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Plus, RefreshCw } from "lucide-react"
import { toast } from "sonner"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { GlossaryOutput } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { PageLightbox } from "@/components/pipeline/components/PageLightbox"
import { createManualId } from "@/components/pipeline/stages/glossary/lib/manualId"
import { AddGlossaryDialog } from "@/components/pipeline/stages/glossary/AddGlossaryDialog"
import { useDockMinimized } from "@/components/app/screens/pipeline/shared/workspacePrefs"
import { cn } from "@/lib/utils"
import { Announcer } from "../../shared/bookpage/announce"
import { bookPageVars, STEP_INK_VARS } from "../../shared/bookpage/columns"
import { StepLine, type StepLineCopy } from "../../shared/bookpage/StepLine"
import { useKeepFocus } from "../../shared/bookpage/useKeepFocus"
import { useUnfinished } from "../../shared/bookpage/useUnfinished"
import { NoMatches } from "../../shared/list/NoMatches"
import { OneRowShell } from "../../shared/pagebypage/OneRowShell"
import { HeaderButton } from "../../shared/pagebypage/headerFold"
import type { FilterChip } from "../../shared/pagebypage/FilterChips"
import { PAGE_PICKER } from "../../shared/pagebypage/PageGroup"
import { ResultsStatusRow } from "../../shared/results/ResultsStatusRow"
import { StepVersionPicker } from "../../shared/StepVersionPicker"
import type { StepProps } from "../../shared/types"
import type { StageSurface } from "../../shared/useStageSurface"
import { glossaryVersionDiff } from "../../shared/versionDiffs"
import type { GlossaryRowContext } from "../GlossaryTermRow"
import type { GlossarySort } from "../SortMenu"
import { buildGlossaryList } from "../glossaryList"
import type { GlossaryRow } from "../glossaryRows"
import type { GlossaryEdits } from "../useGlossaryEdits"
import type { TermOccurrence } from "@/components/pipeline/stages/glossary/lib/occurrences"
import { useBookTexts } from "./useBookTexts"
import { usePageLink } from "../../shared/pagebypage/pageLink"
import { chipCounts, visibleWords, type WordChip } from "./visibleWords"
import { WordList, WordListSkeleton } from "./WordList"
import { GLOSSARY_COLUMNS, WordPageSkeleton, WordPaneSkeleton } from "./GlossaryBLayout"
import { WordPage } from "./WordPage"
import { WordPane } from "./WordPane"
import { findWordSentences, wordOrigin } from "./wordSentences"

const NO_ROWS: readonly string[] = []
const NO_NEEDS: ReadonlySet<string> = new Set()

/**
 * Glossary around the book page (24d-08, 23 Dec): the words in the page list's place, the page a word is on with a
 * frame around it and arrows to its other places, and the word itself. Every change saves on its own as a new version.
 * The server only knows that the whole list is older than the book, so that is one line under the page.
 */
export function GlossaryB({
  stepProps,
  surface,
  loading,
  edits,
  doc,
  ctx,
  occurrences,
}: {
  stepProps: StepProps
  surface: StageSurface
  loading: boolean
  edits: GlossaryEdits
  doc: GlossaryOutput | null | undefined
  ctx: GlossaryRowContext
  occurrences: ReadonlyMap<string, TermOccurrence>
}) {
  const { label, plugin, pages } = stepProps
  const { t, i18n } = useLingui()
  const [dockMinimized] = useDockMinimized()
  const unfinished = useUnfinished(stepProps)
  // The page shown follows the word: a page link is dropped, so the header never names another page.
  usePageLink(null, null, false)
  const rows = edits.items
  const live = doc?.live === true
  const [search, setSearch] = useState("")
  const [chip, setChip] = useState<WordChip | null>(null)
  const [sort, setSort] = useState<GlossarySort>("az")
  const [picked, setPicked] = useState<string | null>(null)
  const [showAdd, setShowAdd] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  // The word whose change is the last one saved: its meaning box shows "Saved · Undo".
  const [lastKey, setLastKey] = useState<string | null>(null)
  const book = useBookTexts(label)

  const editedKeys = edits.editedKeys
  const originOf = useCallback((row: GlossaryRow) => wordOrigin(row, editedKeys.has(row._key)), [editedKeys])
  const ordered = useMemo(() => buildGlossaryList(rows, occurrences, "inline", { search: "", filter: "all", mineOnly: false, sort }).main, [rows, occurrences, sort])
  const shown = useMemo(() => visibleWords(ordered, { chip, search, originOf }), [ordered, chip, search, originOf])
  const counts = useMemo(() => chipCounts(rows, originOf), [rows, originOf])
  const selected = shown.find((row) => row._key === picked) ?? shown[0] ?? null
  // The word that shows stays the one shown when the order changes or, in a first run, other words arrive before it.
  const selectedKey = selected?._key ?? null
  useEffect(() => {
    if (picked === null && selectedKey !== null) setPicked(selectedKey)
  }, [picked, selectedKey])
  const word = selected?.word ?? ""
  const variations = selected?.variations
  const forms = useMemo(() => [word, ...(variations ?? [])], [word, variations])
  const found = useMemo(() => findWordSentences(book.texts, forms, i18n.locale), [book.texts, forms, i18n.locale])
  const [at, setAt] = useState<{ key: string | null; place: number }>({ key: null, place: 0 })
  const place = at.key === selectedKey ? Math.min(at.place, Math.max(0, found.places.length - 1)) : 0
  const goPlace = useCallback((next: number) => setAt({ key: selectedKey, place: next }), [selectedKey])
  const screen = useRef<HTMLDivElement>(null)
  useKeepFocus(screen, NO_ROWS, NO_NEEDS)
  const countOf = useCallback((row: GlossaryRow) => (ctx.occurrencesLoading ? undefined : (ctx.occurrenceOf(row)?.count ?? 0)), [ctx])

  const change = (key: string, apply: () => void) => {
    setLastKey(key)
    apply()
  }
  const addWord = (item: Parameters<GlossaryEdits["addTerm"]>[0]) => {
    const key = edits.addTerm(item)
    setSearch("")
    setChip(null)
    setPicked(key)
    setLastKey(key)
  }

  // The server never gives a removed word's id out again: with its old one, it would come back as an AI word.
  const putBack = (row: GlossaryRow, before: string | null) => {
    const id = createManualId()
    edits.insert({ ...row, id, _key: id }, before)
    setPicked(id)
  }

  const chips: FilterChip<WordChip>[] = [
    { value: "edited", label: t`Edited by you`, count: loading ? undefined : counts.edited },
    { value: "added", label: t`Added by you`, count: loading ? undefined : counts.added },
    { value: "hidden", label: t`Hidden`, count: loading ? undefined : counts.hidden },
  ]
  const versionDiff = useMemo(() => glossaryVersionDiff(t), [t])
  const addDisabledReason = ctx.locked ? t`Wait for the glossary to finish generating.` : undefined

  const copy: StepLineCopy = {
    title: t`The book changed after these words were found`,
    note:
      counts.edited > 0
        ? t`${plural(counts.edited, { one: "Finding words again keeps your edit.", other: "Finding words again keeps your # edits." })} Keep as is accepts the list for the book as it is now.`
        : t`Finding words again keeps the words you add, change or hide. Keep as is accepts the list for the book as it is now.`,
    again: t`Find words again`,
    running: live ? t`Finding words…` : t`Finding words again…`,
    runningNote: live
      ? t`New words show up here as they are found. Editing is paused until it finishes.`
      : t`These words stay here until the new list is saved. Editing is paused until it finishes.`,
  }
  const noMatches = (
    <NoMatches
      query={search}
      noun={t`words`}
      total={rows.length}
      filtered={chip !== null}
      reason={chip === "added" ? t`You haven't added any words.` : chip === "hidden" ? t`No word is hidden. Hidden words stay out of the book and show up here.` : chip === "edited" ? t`You haven't changed any word yet.` : undefined}
      onClear={() => {
        setSearch("")
        setChip(null)
      }}
    />
  )

  return (
    <Announcer>
    <OneRowShell
      stepProps={stepProps}
      header={{
        title: getStageLabelI18n("glossary"),
        count: null,
        quiet: true,
        help: {
          title: t`How the glossary works`,
          body: t`AI picked these words from the book. Change a meaning, its other forms, emoji or picture, add your own words, or hide the ones your readers already know. Hidden words stay out of the book and out of future runs. Every change saves on its own as a new version.`,
        },
        search: { value: search, onChange: setSearch, placeholder: t`Search words`, matches: search.trim() ? { shown: shown.length, total: rows.length } : undefined },
        searchWidth: 200,
        chips: { options: chips, value: chip, onChange: setChip, ariaLabel: t`Show words` },
        rerun: (
          <HeaderButton icon={RefreshCw} tip={t`Find words again`} onClick={surface.retry.run} disabled={!surface.retry.canRun}>
            <Trans>Find words again</Trans>
          </HeaderButton>
        ),
        actions: (
          <HeaderButton icon={Plus} main tip={addDisabledReason ?? t`Add word`} onClick={() => setShowAdd(true)} disabled={!!addDisabledReason}>
            <Trans>Add word</Trans>
          </HeaderButton>
        ),
        after: (
          <StepVersionPicker
            label={label}
            step="glossary"
            currentVersion={live ? null : (doc?.version ?? null)}
            isSaving={edits.saving}
            dirty={edits.dirty}
            onRestored={edits.discard}
            diff={versionDiff}
            triggerClassName={PAGE_PICKER}
            pending={loading}
          />
        ),
      }}
      notice={
        <ResultsStatusRow
          look="notice"
          loading={loading}
          label={label}
          slug={plugin.slug}
          hex={plugin.hex}
          streams={live}
          outcome={{ pages, retry: surface.retry, onOpenPage: setLightbox }}
        />
      }
      extra={
        <>
          {surface.dialogs}
          <AddGlossaryDialog open={showAdd} onOpenChange={setShowAdd} bookLabel={label} existingItems={rows} onAdd={addWord} />
          <PageLightbox
            bookLabel={label}
            pageId={lightbox}
            open={lightbox != null}
            onOpenChange={(open) => {
              if (!open) setLightbox(null)
            }}
          />
        </>
      }
    >
      <div ref={screen} data-book-page-screen="" style={bookPageVars(dockMinimized)} className={cn(STEP_INK_VARS, GLOSSARY_COLUMNS)}>
        {loading ? (
          <WordListSkeleton />
        ) : (
          <WordList rows={shown} selectedKey={selectedKey} onSelect={setPicked} originOf={originOf} countOf={countOf} sort={sort} onSort={setSort} empty={noMatches} />
        )}
        <div className="flex min-h-0 min-w-0 flex-col pb-[var(--dock-room)]">
          {loading ? (
            <WordPageSkeleton />
          ) : (
            <>
              {selected && <WordPage label={label} pages={pages} forms={forms} found={found} place={place} onPlace={goPlace} loading={book.isLoading} />}
              <StepLine label={label} stage="glossary" running={ctx.locked} unfinished={unfinished} copy={copy} />
            </>
          )}
        </div>
        <div key={selectedKey} className="min-h-0 min-w-0 overflow-y-auto overscroll-contain px-2.5 pt-2.5 pb-[calc(var(--dock-room)+24px)] [scrollbar-width:thin]">
          {loading ? (
            <WordPaneSkeleton />
          ) : (
            selected && (
              <WordPane
                label={label}
                row={selected}
                origin={originOf(selected)}
                locked={ctx.locked}
                lockedReason={addDisabledReason}
                found={found}
                textsLoading={book.isLoading}
                place={place}
                onPlace={goPlace}
                save={lastKey !== selected._key ? undefined : edits.saveError ? "failed" : edits.saving ? "saving" : edits.lastChange ? "saved" : undefined}
                onRetry={() => void edits.save().catch(() => undefined)}
                onUndo={edits.lastChange?.undo}
                onMeaning={(definition) => change(selected._key, () => edits.editText(selected._key, { definition }))}
                onEmojis={(emojis) => change(selected._key, () => edits.editText(selected._key, { emojis }))}
                onForms={(next) => change(selected._key, () => edits.update(selected._key, { variations: next }))}
                onPicture={(imageId) => change(selected._key, () => edits.setPicture(selected._key, imageId))}
                onHide={(hidden) => {
                  // The hidden band has its own Undo: no "Saved · Undo" under the meaning for this one.
                  setLastKey(null)
                  edits.setPruned(selected._key, hidden)
                }}
                onRemove={() => {
                  // Same as a removed contents entry: the word goes at once, a toast's Undo puts it back in place.
                  const removed = selected
                  const index = rows.findIndex((row) => row._key === removed._key)
                  const before = index > 0 ? rows[index - 1]._key : null
                  setLastKey(null)
                  edits.removeTerm(removed._key)
                  toast(t`“${removed.word}” deleted`, { action: { label: t`Undo`, onClick: () => putBack(removed, before) } })
                }}
                textId={ctx.textIdOf(selected)}
                video={ctx.videoOf(selected)}
                videos={ctx.videos}
                videoBlockedReason={ctx.locked ? ctx.videoBlockedReason : edits.saving ? t`Wait for the save to finish.` : undefined}
              />
            )
          )}
        </div>
      </div>
    </OneRowShell>
    </Announcer>
  )
}
