import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react"
import { RefreshCw, Volume2, WandSparkles } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { getAudioUrl, type WordTimestamp, type WordTimestampEditGuard, type WordTimestampSaveResponse } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { isEasyReadEntry } from "@/components/pipeline/stages/languages/lib/catalog-entries"
import { WordTimestampViewer } from "@/components/pipeline/stages/languages/components/WordTimestampViewer"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { StepProps } from "../../shared/types"
import { NoMatches } from "../../shared/list/NoMatches"
import { PageByPageScreen } from "../../shared/pagebypage/PageByPageScreen"
import { type PageListEntry } from "../../shared/pagebypage/PageList"
import { PageThumb, PlainPage } from "../../shared/pagebypage/PageThumb"
import { clipName } from "../../shared/pagebypage/itemNames"
import { ResultsStatusRow } from "../../shared/results/ResultsStatusRow"
import { FOLD, HeaderButton, useHeaderFold } from "../../shared/pagebypage/headerFold"
import { usePageByPageHelp } from "../../shared/pagebypage/help"
import type { FilterChip } from "../../shared/pagebypage/FilterChips"
import { useReportSave } from "../../shared/results/SaveTick"
import { OptionMenu } from "../../shared/pagebypage/OptionMenu"
import type { ClipAbility } from "../SpeechClipRow"
import type { SpeechBusyIds } from "../SpeechClipList"
import { matchesClip, type SpeechRow } from "../speechRows"
import { languageName } from "../languageName"
import type { useSpeechModel } from "../useSpeechModel"
import { ReviewBand, type ReviewCopy } from "../../shared/review/ReviewBand"
import { useReviewFilter } from "../../shared/review/useReviewFilter"
import { useStageReview } from "../../shared/review/useStageReview"
import type { ClipCardActions } from "./ClipCard"
import { ReadAloudGroupsSkeleton, ReadAloudPageGroup, type ClipContext, type ReadAloudGroup } from "./ReadAloudPageGroup"
import { useClipPlayer } from "./useClipPlayer"
import { useSpeechTextSave } from "./useSpeechTextSave"

type ReadAloudFilter = "all" | "adjusted" | "skipped" | "edited" | "missing" | "failed"

const OTHER = "other"
/** A clip's card has what the voice says, the recording and its word timing. */
const CARD_KINDS = ["preparation", "audio", "timestamps"] as const

// eslint-disable-next-line lingui/no-unlocalized-strings -- file input accept list
const AUDIO_ACCEPT = ".mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg"

export interface ReadAloudPageByPageProps {
  stepProps: StepProps
  model: ReturnType<typeof useSpeechModel>
  loading: boolean
  ability: ClipAbility
  busy: SpeechBusyIds
  again: { run: () => void; canRun: boolean; reason?: string | null }
  onUpload: (textId: string, file: File) => void
  onSaveTimestamps: (textId: string, words: WordTimestamp[], duration: number, guard: WordTimestampEditGuard) => Promise<WordTimestampSaveResponse>
  versionPicker: ReactNode
  dialogs: ReactNode
}

/** "12 min 40 s" (or "40 s" under a minute). */
function useLength() {
  const { t } = useLingui()
  return (seconds: number) => {
    const whole = Math.round(seconds)
    const minutes = Math.floor(whole / 60)
    const rest = whole % 60
    return minutes > 0 ? t`${minutes} min ${rest} s` : t`${rest} s`
  }
}

/**
 * Read aloud, page by page (results figma 10792:4382, round 9): the voice language in a picker after the count,
 * and every page's clips as full-width rows: play (one at a time; the words light up when the clip has word timing), Don't read,
 * and "What the voice says" always editable. Saving a change makes that clip's audio again; Undo moves the
 * speech texts back to the version before it.
 */
export function ReadAloudPageByPage({ stepProps, model, loading, ability, busy, again, onUpload, onSaveTimestamps, versionPicker, dialogs }: ReadAloudPageByPageProps) {
  const { label, plugin, pages } = stepProps
  const { t, i18n } = useLingui()
  const pageByPageHelp = usePageByPageHelp("speech")
  const formatLength = useLength()
  const { language, rows, counts, audio, exclusions, speechById, voices, slot } = model
  const [filter, setFilter] = useState<ReadAloudFilter>("all")
  const [search, setSearch] = useState("")
  const query = useDeferredValue(search).trim().toLocaleLowerCase()
  const player = useClipPlayer()
  const speech = useSpeechTextSave(label, language)
  useReportSave(speech.source)
  const [timingFor, setTimingFor] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const fileFor = useRef<string | null>(null)

  // A new language or voice: what plays belongs to the old one.
  const stopPlayer = player.stop
  useEffect(() => stopPlayer(), [language, slot, stopPlayer])

  const isAdjusted = useCallback((id: string) => {
    const entry = speechById.get(id)
    return !!entry && entry.generation.mode !== "manual" && entry.speechText !== null && entry.speechText !== entry.displayText
  }, [speechById])
  const isEdited = useCallback((id: string) => speechById.get(id)?.generation.mode === "manual", [speechById])

  const matchesFilter = useCallback(
    (row: SpeechRow, which: ReadAloudFilter) => {
      switch (which) {
        case "adjusted":
          return row.state !== "muted" && isAdjusted(row.id)
        case "edited":
          return isEdited(row.id)
        case "skipped":
          return row.state === "muted"
        case "missing":
          return matchesClip(row, "missing")
        case "failed":
          return row.state === "failed"
        default:
          return true
      }
    },
    [isAdjusted, isEdited],
  )

  const tabCounts = useMemo(() => {
    const out: Record<ReadAloudFilter, number> = { all: rows.length, adjusted: 0, skipped: 0, edited: 0, missing: 0, failed: 0 }
    for (const row of rows)
      for (const key of ["adjusted", "skipped", "edited", "missing", "failed"] as const) if (matchesFilter(row, key)) out[key] += 1
    return out
  }, [rows, matchesFilter])
  const activeFilter: ReadAloudFilter = (filter === "failed" || filter === "missing") && tabCounts[filter] === 0 ? "all" : filter

  // Pages in book order, then the clips that sit on no page (quizzes, glossary).
  const groups = useMemo(() => {
    const pageIds = new Set(pages.map((page) => page.pageId))
    const byPage = new Map<string, SpeechRow[]>()
    for (const row of rows) {
      const key = row.pageId && pageIds.has(row.pageId) ? row.pageId : OTHER
      const list = byPage.get(key) ?? []
      list.push(row)
      byPage.set(key, list)
    }
    const list: ReadAloudGroup[] = []
    for (const page of pages) {
      const pageRows = byPage.get(page.pageId)
      if (!pageRows) continue
      list.push({
        key: page.pageId,
        pageNumber: page.pageNumber,
        hasPicture: page.imageCount > 0,
        title: <Trans>Page {page.pageNumber}</Trans>,
        thumb: <PageThumb label={label} pageId={page.pageId} hasPicture={page.imageCount > 0} size="header" />,
        rows: pageRows,
        total: pageRows.length,
        numberOf: new Map(pageRows.map((row, index) => [row.id, index + 1])),
      })
    }
    const other = byPage.get(OTHER)
    if (other)
      list.push({
        key: OTHER,
        pageNumber: null,
        hasPicture: false,
        title: <Trans>Not on a page</Trans>,
        thumb: <PlainPage size="header" />,
        rows: other,
        total: other.length,
        numberOf: new Map(other.map((row, index) => [row.id, index + 1])),
      })
    return list
  }, [rows, pages, label])

  const review = useStageReview(label, "speech", { language, voiceSlot: slot, kinds: CARD_KINDS })
  const { attention } = review.marks
  const listed = useMemo(() => new Set(rows.map((row) => row.id)), [rows])
  const reviewFilter = useReviewFilter(review, listed)
  const onlyIds = reviewFilter.ids

  const matches = useCallback(
    (row: SpeechRow) =>
      (!onlyIds || onlyIds.has(row.id)) &&
      matchesFilter(row, activeFilter) &&
      (!query || row.text.toLocaleLowerCase().includes(query) || (speechById.get(row.id)?.speechText ?? "").toLocaleLowerCase().includes(query)),
    [matchesFilter, activeFilter, query, speechById, onlyIds],
  )
  const shown = useMemo(() => groups.map((group) => ({ ...group, rows: group.rows.filter(matches) })).filter((group) => group.rows.length > 0), [groups, matches])
  const shownClips = useMemo(() => shown.reduce((sum, group) => sum + group.rows.length, 0), [shown])

  const entries = useMemo<PageListEntry[] | null>(
    () =>
      loading
        ? null
        : shown.map((group) => {
            const has = (state: SpeechRow["state"]) => group.rows.some((row) => row.state === state)
            const toReview = group.rows.filter((row) => attention.has(row.id)).length
            const noClip = has("missing") ? t`Some texts have no clip yet` : null
            const needsReview = t`${plural(toReview, { one: "# clip may need attention", other: "# clips may need attention" })}`
            return {
              key: group.key,
              title: group.pageNumber === null ? <Trans>Not on a page</Trans> : <Trans>Page {group.pageNumber}</Trans>,
              sub: t`${plural(group.rows.length, { one: "# clip", other: "# clips" })}`,
              thumb: group.pageNumber === null ? <PlainPage /> : <PageThumb label={label} pageId={group.key} hasPicture={group.hasPicture} />,
              goLabel: group.pageNumber === null ? t`Go to the clips not on a page` : t`Go to page ${group.pageNumber}`,
              short: group.pageNumber === null ? "—" : String(group.pageNumber),
              ...(has("failed")
                ? { status: "failed" as const, statusLabel: t`Some clips couldn't be recorded` }
                : toReview > 0
                  ? { status: "review" as const, statusLabel: noClip ? `${needsReview} · ${noClip}` : needsReview }
                  : noClip
                    ? { status: "partial" as const, statusLabel: noClip }
                    : has("waiting")
                      ? { status: "now" as const, statusLabel: t`Waiting for audio` }
                      : {}),
              edited: group.rows.some((row) => isEdited(row.id)),
            }
          }),
    [loading, shown, label, isEdited, attention, t],
  )

  // --- What the cards share (stable while a clip plays) ---
  const viaCategory = t`A content type switch in the Speech settings skips it.`
  const viaSource = t`It is skipped with its source text; read that one aloud instead.`
  const skipLockedReason = useCallback(
    (id: string) => {
      const exclusion = exclusions.exclusionFor(id)
      if (exclusion.byCategory) return viaCategory
      if (exclusion.byId && isEasyReadEntry(id) && !exclusions.excludedIdSet.has(id)) return viaSource
      return undefined
    },
    [exclusions, viaCategory, viaSource],
  )

  const rowsById = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows])
  const { toggle: togglePlay, stop, currentId } = player
  const toggleSkip = exclusions.toggle
  const saveSpeech = speech.save
  const generate = audio.generate.mutate
  const transcribe = audio.transcribe.mutate
  const timestampsById = audio.timestampsById
  const actions = useMemo<ClipCardActions>(
    () => ({
      onPlay: (row) => {
        if (row.audio) togglePlay(row.id, getAudioUrl(label, language, row.audio.fileName, row.audio.cacheKey))
      },
      onToggleSkip: (id) => {
        if (currentId() === id) stop()
        toggleSkip(id)
      },
      onSpeech: (row, text) => {
        const entry = speechById.get(row.id)
        if (!entry) return
        // An empty box reads the text as written.
        const next = text.trim() ? text : entry.displayText
        if (next === (entry.speechText ?? entry.displayText)) return
        if (currentId() === row.id) stop()
        saveSpeech(row.id, next)
      },
      onUndo: speech.undo,
      onGenerate: (id) => generate(id),
      onPickFile: (id) => {
        fileFor.current = id
        fileRef.current?.click()
      },
      onTiming: (id) => {
        if (timestampsById[id]) setTimingFor(id)
        else transcribe(id)
      },
    }),
    [togglePlay, stop, currentId, label, language, toggleSkip, speechById, saveSpeech, speech.undo, generate, transcribe, timestampsById],
  )
  const busyIds = useMemo(() => ({ generating: busy.generating, uploading: busy.uploading, transcribing: busy.transcribing }), [busy.generating, busy.uploading, busy.transcribing])
  const context = useMemo<ClipContext>(
    () => ({ speechById, timestampsById, skipLockedReason, ability, busy: busyIds, errorFor: audio.errorFor, actions }),
    [speechById, timestampsById, skipLockedReason, ability, busyIds, audio.errorFor, actions],
  )

  const playing = player.state
  const playGroup = playing.id ? (rowsById.get(playing.id)?.pageId ?? OTHER) : null
  const failedGroup = playing.failedId ? (rowsById.get(playing.failedId)?.pageId ?? OTHER) : null
  const lastSave = [...speech.rows.entries()][0] ?? null
  const saveGroup = lastSave ? (rowsById.get(lastSave[0])?.pageId ?? OTHER) : null
  const playFor = (key: string) =>
    playing.id && playGroup === key
      ? { id: playing.id, state: { active: true, playing: playing.playing, duration: playing.duration, failed: false, clock: player.clock } }
      : playing.failedId && failedGroup === key
        ? { id: playing.failedId, state: { active: false, playing: false, duration: 0, failed: true, clock: null } }
        : null

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.currentTarget.value = ""
    if (file && fileFor.current) onUpload(fileFor.current, file)
  }

  // --- Status line, tabs, language ---
  const readyLength = useMemo(() => {
    const ready = rows.filter((row) => row.state === "ready")
    if (ready.length === 0 || ready.some((row) => !timestampsById[row.id])) return null
    return ready.reduce((sum, row) => sum + (timestampsById[row.id]?.duration ?? 0), 0)
  }, [rows, timestampsById])
  const missing = counts.missing + counts.failed

  type Chip = Exclude<ReadAloudFilter, "all">
  const countOf = (key: Chip) => (loading ? undefined : tabCounts[key])
  const chips: FilterChip<Chip>[] = [
    { value: "adjusted", label: t`Adjusted for speech`, count: countOf("adjusted") },
    { value: "skipped", label: t`Skipped`, count: countOf("skipped") },
    { value: "edited", label: t`Edited by you`, count: countOf("edited") },
    { value: "missing", label: t`No audio`, count: countOf("missing") },
    { value: "failed", label: t`Failed`, count: countOf("failed"), tone: "attention" },
  ]
  const languageOptions = model.languages.map((code) => ({ value: code, label: languageName(code, i18n.locale), short: code.toUpperCase() }))
  const voiceOptions = [
    { value: "primary" as const, label: voices.primary.name ? t`Main · ${voices.primary.name}` : t`Main voice`, short: voices.primary.name || undefined },
    { value: "secondary" as const, label: voices.secondary.name ? t`Second · ${voices.secondary.name}` : t`Second voice`, short: voices.secondary.name || undefined },
  ]
  const picker = (
    <>
      {model.languages.length > 0 && (
        <OptionMenu
          look="picker"
          icon={<Volume2 aria-hidden className="size-4 text-muted-foreground" />}
          options={languageOptions}
          value={language}
          onChange={(code) => {
            model.setLanguage(code)
            setFilter("all")
          }}
          ariaLabel={t`Language to listen to`}
        />
      )}
      {voices.hasSecondary && <OptionMenu look="picker" label={<Trans>Voice</Trans>} options={voiceOptions} value={slot} onChange={model.setSlot} ariaLabel={t`Narrator voice`} />}
    </>
  )

  const reviewCopy: ReviewCopy = {
    count: (count) => t`${plural(count, { one: "# clip", other: "# clips" })}`,
    updating: (count) => t`${plural(count, { one: "Making # clip…", other: "Making # clips…" })}`,
    updated: (count) => t`${plural(count, { one: "# clip was made.", other: "# clips were made." })}`,
    kept: (count) => t`${plural(count, { one: "# clip is marked current. Nothing was regenerated.", other: "# clips are marked current. Nothing was regenerated." })}`,
    editsKept: () => (review.plan.replace.length > 0 ? t`Your edits were kept: keep them, or replace them with new audio.` : null),
  }
  // While the step runs, texts with no clip yet are on their way, not a problem.
  const showBand = !loading && (!ability.locked || review.updating || attention.size > 0)

  let body: ReactNode
  if (loading) body = <ReadAloudGroupsSkeleton />
  else if (shown.length === 0)
    body = (
      <NoMatches
        query={search}
        noun={t`clips`}
        total={rows.length}
        filtered={activeFilter !== "all" || reviewFilter.only}
        reason={
          activeFilter === "adjusted"
            ? t`The voice reads every text as written.`
            : activeFilter === "skipped"
              ? t`Every clip is read aloud.`
              : activeFilter === "edited"
                ? t`You haven't changed what the voice says yet.`
                : undefined
        }
        onClear={() => {
          setSearch("")
          setFilter("all")
          reviewFilter.clear()
        }}
      />
    )
  else
    body = shown.map((group) => (
      <ReadAloudPageGroup
        key={`${language}:${slot}:${group.key}`}
        label={label}
        group={group}
        context={context}
        review={review.marks}
        play={playFor(group.key)}
        save={lastSave && saveGroup === group.key ? { id: lastSave[0], row: lastSave[1] } : null}
      />
    ))

  const timingRow = timingFor ? rowsById.get(timingFor) : undefined
  const timing = timingFor ? timestampsById[timingFor] : undefined
  const timingGroup = timingRow ? groups.find((group) => group.rows.includes(timingRow)) : undefined

  return (
    <PageByPageScreen
      stepProps={stepProps}
      def={{
        title: getStageLabelI18n("speech"),
        count: loading ? undefined : <ClipCount clips={rows.length} length={readyLength !== null ? formatLength(readyLength) : null} />,
        help: pageByPageHelp,
        search: { value: search, onChange: setSearch, placeholder: t`Search clips`, matches: query ? { shown: shownClips, total: rows.length } : undefined },
        searchWidth: 200,
        picker,
        chips: { options: chips, value: activeFilter === "all" ? null : activeFilter, onChange: (next) => setFilter(next ?? "all"), ariaLabel: t`Show clips` },
        actions: !loading && missing > 0 && (
              <HeaderButton
                icon={WandSparkles}
                badge={missing}
                tip={t`Make ${missing} missing`}
                onClick={again.run}
                disabled={!again.canRun}
                title={again.reason ?? t`Makes only the clips that have no audio yet. Your recordings and edits are kept.`}
              >
                <Trans>Make {missing} missing</Trans>
              </HeaderButton>
        ),
        rerun: (
          <HeaderButton main icon={RefreshCw} tip={t`Make audio again`} onClick={again.run} disabled={!again.canRun}>
            <Trans>Make audio again</Trans>
          </HeaderButton>
        ),
        after: versionPicker,
        notice: (
          <ResultsStatusRow
            look="notice" loading={loading}
            label={label}
            slug={plugin.slug}
            hex={plugin.hex}
            streams
            outcome={{ pages, retry: { run: again.run, canRun: again.canRun, reason: again.reason }, onShowFailed: () => setFilter("failed"), failedItems: counts.failed }}
          />
        ),
        banner: showBand ? <ReviewBand review={review} copy={reviewCopy} only={reviewFilter.only} onOnly={reviewFilter.setOnly} /> : null,
        entries,
        listCount: shown.length,
        listLegendLabels: { partial: t`No audio yet`, failed: t`Audio failed` },
        listLabel: t`Pages with clips`,
        children: body,
        extra: (
          <>
            {/* One player for the screen: starting a clip stops the one before. */}
            <audio ref={player.audioRef} preload="none" className="hidden" />
            <input ref={fileRef} type="file" accept={AUDIO_ACCEPT} className="hidden" tabIndex={-1} aria-hidden onChange={handleFile} />
            <Dialog open={!!timing} onOpenChange={(open) => !open && setTimingFor(null)}>
              <DialogContent className="max-w-2xl">
                <DialogHeader>
                  <DialogTitle>
                    <Trans>Word timing</Trans>
                  </DialogTitle>
                  <DialogDescription>
                    {timingRow && timingGroup
                      ? timingGroup.pageNumber !== null
                        ? t`Page ${timingGroup.pageNumber} · ${clipName(i18n, timingGroup.numberOf.get(timingRow.id) ?? 0, timingGroup.total)}`
                        : clipName(i18n, timingGroup.numberOf.get(timingRow.id) ?? 0, timingGroup.total)
                      : null}
                  </DialogDescription>
                </DialogHeader>
                {timing && timingFor && (
                  <WordTimestampViewer
                    key={`${label}:${language}:${timing.voiceSlot ?? "primary"}:${timingFor}`}
                    bookLabel={label}
                    timestamps={timing}
                    onSave={(words, duration, guard) => onSaveTimestamps(timingFor, words, duration, guard)}
                    isSaving={busy.savingTimestamps === timingFor}
                    columns={4}
                    accent={plugin.hex}
                    disabled={ability.locked}
                    defaultExpanded
                  />
                )}
              </DialogContent>
            </Dialog>
            {dialogs}
          </>
        ),
      }}
    />
  )
}

/** "1,865 clips · 12 min 40 s"; the length goes first when the header runs out of room. */
function ClipCount({ clips, length }: { clips: number; length: string | null }) {
  const { t } = useLingui()
  const fold = useHeaderFold()
  const count = t`${plural(clips, { one: "# clip", other: "# clips" })}`
  return length !== null && fold < FOLD.length ? t`${count} · ${length}` : count
}
