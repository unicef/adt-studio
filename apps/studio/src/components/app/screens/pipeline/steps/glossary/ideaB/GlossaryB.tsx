import { SourceGenerationNotice } from "@/components/pipeline/components/SourceGenerationNotice"
import { useCallback, useMemo, useState } from "react"
import { Check, Plus, RefreshCw } from "lucide-react"
import { toast } from "sonner"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { GlossaryOutput } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { PageLightbox } from "@/components/pipeline/components/PageLightbox"
import { AddGlossaryDialog } from "@/components/pipeline/stages/glossary/AddGlossaryDialog"
import type { ActionMenuEntry } from "@/components/ui/action-menu"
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
import { GlossaryBLayout, WordPaneSkeleton } from "./GlossaryBLayout"
import { WordPane } from "./WordPane"
import { wordOrigin } from "./wordSentences"

/**
 * Glossary · B (Design source 10825:6056, picked 10 Dec): one header row, a plain word list (word, meaning, count;
 * hidden words stay, faded) beside the selected word. Every change saves on its own as a new version; the meaning
 * saves when you leave its box and shows "Saved · Undo". Hide and Remove word are in the word's ⋯.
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
  const { label, plugin } = stepProps
  const { t } = useLingui()
  // Glossary has no page view: a page link is dropped so the header doesn't name a page it isn't showing.
  usePageLink(null, null, false)
  const rows = edits.items
  const live = doc?.live === true
  const [search, setSearch] = useState("")
  const [chip, setChip] = useState<WordChip | null>(null)
  const [sort, setSort] = useState<GlossarySort>("book")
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

  const chips: FilterChip<WordChip>[] = [
    { value: "edited", label: t`Edited by you`, count: loading ? undefined : counts.edited },
    { value: "added", label: t`Added by you`, count: loading ? undefined : counts.added },
    { value: "hidden", label: t`Hidden`, count: loading ? undefined : counts.hidden },
  ]
  const sortLabels: Record<GlossarySort, string> = { book: t`Book order`, az: t`A–Z`, za: t`Z–A`, usage: t`Most used`, rare: t`Least used` }
  const menu: ActionMenuEntry[] = (Object.keys(sortLabels) as GlossarySort[]).map((value) => ({
    icon: value === sort ? Check : undefined,
    label: value === sort ? sortLabels[value] : <span className="pl-6">{sortLabels[value]}</span>,
    onClick: () => setSort(value),
  }))
  const versionDiff = useMemo(() => glossaryVersionDiff(t), [t])
  const addDisabledReason = ctx.locked ? t`Wait for the glossary to finish generating.` : undefined
  const savingNow = edits.saving
  const failedNow = !!edits.saveError

  let list
  if (loading) list = <WordListSkeleton />
  else if (shown.length === 0)
    list = (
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
  else list = <WordList rows={shown} selectedKey={selected?._key ?? null} onSelect={setPicked} originOf={originOf} countOf={countOf} ariaLabel={t`Words`} />

  return (
    <OneRowShell
      stepProps={stepProps}
      header={{
        title: getStageLabelI18n("glossary"),
        count: loading ? undefined : t`${plural(rows.length, { one: "# word", other: "# words" })}`,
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
        menu,
      }}
      notice={
        <>
          {/* Develop's "Generated before your latest edits" (as on Contents and Quizzes, board card 12). */}
          <SourceGenerationNotice bookLabel={label} stage="glossary" follow={false} look="band" />
          <ResultsStatusRow
            look="notice"
            loading={loading}
            label={label}
            slug={plugin.slug}
            hex={plugin.hex}
            streams={live}
            outcome={{ pages: stepProps.pages, retry: surface.retry, onOpenPage: setLightbox }}
          />
        </>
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
      <GlossaryBLayout
        list={list}
        pane={
          loading ? (
            <WordPaneSkeleton />
          ) : selected ? (
            <WordPane
              key={selected._key}
              label={label}
              row={selected}
              origin={originOf(selected)}
              locked={ctx.locked}
              lockedReason={addDisabledReason}
              texts={book.texts}
              textsLoading={book.isLoading}
              saved={lastKey === selected._key && (!!edits.lastChange || savingNow)}
              saving={lastKey === selected._key && savingNow}
              failed={lastKey === selected._key && failedNow}
              onRetry={() => void edits.save().catch(() => undefined)}
              onUndo={edits.lastChange?.undo}
              onMeaning={(definition) => change(selected._key, () => edits.editText(selected._key, { definition }))}
              onEmojis={(emojis) => change(selected._key, () => edits.editText(selected._key, { emojis }))}
              onForms={(variations) => change(selected._key, () => edits.update(selected._key, { variations }))}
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
                toast(t`“${removed.word}” deleted`, { action: { label: t`Undo`, onClick: () => edits.insert(removed, before) } })
              }}
              onOpenPage={setLightbox}
              textId={ctx.textIdOf(selected)}
              video={ctx.videoOf(selected)}
              videos={ctx.videos}
              videoBlockedReason={ctx.locked ? ctx.videoBlockedReason : edits.saving ? t`Wait for the save to finish.` : undefined}
            />
          ) : null
        }
      />
    </OneRowShell>
  )
}
