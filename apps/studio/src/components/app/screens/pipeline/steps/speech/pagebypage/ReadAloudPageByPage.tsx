import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react"
import { WandSparkles } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { OutputStatus } from "@adt/types"
import { getAudioUrl, type WordTimestamp, type WordTimestampEditGuard, type WordTimestampSaveResponse } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { needsAttention } from "@/components/pipeline/components/output-review/review-plan"
import { isAnswerEntry, isEasyReadEntry, type CatalogCategory } from "@/components/pipeline/stages/languages/lib/catalog-entries"
import { WordTimestampViewer } from "@/components/pipeline/stages/languages/components/WordTimestampViewer"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useOutputs } from "@/hooks/use-outputs"
import type { StepProps } from "../../shared/types"
import { NoMatches } from "../../shared/list/NoMatches"
import { BookPageScreen, type BookPageGroup, type PageItem } from "../../shared/bookpage/BookPageScreen"
import { ChoicePicker, type Choice } from "../../shared/bookpage/ChoicePicker"
import { TextTypePicker } from "../../shared/bookpage/TextTypePicker"
import { useReasonWords, type ItemStateCopy } from "../../shared/bookpage/ItemState"
import type { MarkKind, PageMark } from "../../shared/bookpage/marks"
import type { NeedYouCopy } from "../../shared/bookpage/NeedYou"
import { marksOf } from "../../shared/bookpage/pageMarks"
import { clipName } from "../../shared/pagebypage/itemNames"
import { ResultsStatusRow } from "../../shared/results/ResultsStatusRow"
import { HeaderButton } from "../../shared/pagebypage/headerFold"
import { rowTag } from "../../translate/pagebypage/placeTag"
import { usePageByPageHelp } from "../../shared/pagebypage/help"
import type { FilterChip } from "../../shared/pagebypage/FilterChips"
import { useReportSave } from "../../shared/results/SaveTick"
import { localeKey, outputKey, useStageReview } from "../../shared/review/useStageReview"
import type { ClipAbility } from "../SpeechClipRow"
import type { SpeechBusyIds } from "../SpeechClipList"
import { matchesClip, type SpeechRow } from "../speechRows"
import { languageName } from "../languageName"
import type { useSpeechBulk } from "../useSpeechBulk"
import type { useSpeechModel } from "../useSpeechModel"
import { ClipRow, IDLE_PLAY, type ClipActions, type ClipPlay } from "./ClipRow"
import { PageNumbersQuestion, usePageNumbers } from "./PageNumbers"
import { clipNeedOf, type ClipNeed, type ClipOutputs } from "./clipNeed"
import { useClipPlayer } from "./useClipPlayer"
import { useSpeechTextSave } from "./useSpeechTextSave"
import { usePageWords } from "../../shared/list/pageWords"
import { AgainButton } from "../../shared/pagebypage/AgainButton"

type ReadAloudFilter = "all" | "adjusted" | "skipped" | "edited" | "missing" | "failed" | "numbers"

const OTHER = "other"
/** The original's clip in the player, which holds one clip at a time. */
const originalKey = (id: string) => `original:${id}`
/** The id of a clip's place on the built page: an Easy Read text sits where the text does. */
const placeIdOf = (id: string) => id.replace(/_easy_read$/, "")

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
  /** Word timing for every clip, and Delete all audio: the ⋯ menu. */
  bulk: Pick<ReturnType<typeof useSpeechBulk>, "items" | "note">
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
 * Read aloud around the book page (results look A, 23 Dec): the language and the voice in pickers, the pages with what
 * they need in words, the built page, and the page's clips: play (one at a time; the words light up when the clip has
 * word timing) and what the voice says, edited in place. Saving a wording makes that clip's audio out of date; Undo
 * moves the speech texts back to the version before it.
 */
export function ReadAloudPageByPage({ stepProps, model, loading, ability, busy, again, onUpload, onSaveTimestamps, versionPicker, bulk, dialogs }: ReadAloudPageByPageProps) {
  const { label, plugin, pages } = stepProps
  const { t, i18n } = useLingui()
  const pageWords = usePageWords()
  const pageByPageHelp = usePageByPageHelp("speech")
  const formatLength = useLength()
  const { data: catalog } = useOutputs(label)
  const { language, rows, counts, audio, exclusions, speechById, voices, slot, isBase, audioFolder, baseAudioFolder } = model
  const [filter, setFilter] = useState<ReadAloudFilter>("all")
  const [type, setType] = useState<CatalogCategory>("all")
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

  const numbers = usePageNumbers(rows, exclusions)
  const { asked } = numbers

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
        case "numbers":
          return asked.has(row.id)
        default:
          return true
      }
    },
    [isAdjusted, isEdited, asked],
  )

  // The chips count what the text type leaves.
  const typeRows = useMemo(() => (type === "all" ? rows : rows.filter((row) => row.category === type)), [rows, type])
  const tabCounts = useMemo(() => {
    const out: Record<ReadAloudFilter, number> = { all: typeRows.length, adjusted: 0, skipped: 0, edited: 0, missing: 0, failed: 0, numbers: 0 }
    for (const row of typeRows)
      for (const key of ["adjusted", "skipped", "edited", "missing", "failed", "numbers"] as const) if (matchesFilter(row, key)) out[key] += 1
    return out
  }, [typeRows, matchesFilter])
  const activeFilter: ReadAloudFilter = (filter === "failed" || filter === "missing" || filter === "numbers") && tabCounts[filter] === 0 ? "all" : filter

  // Pages in book order, then the clips that sit on no page (quizzes, glossary).
  const byPage = useMemo(() => {
    const known = new Set(pages.map((page) => page.pageId))
    const own = new Map<string, SpeechRow[]>()
    for (const row of rows) {
      const key = row.pageId && known.has(row.pageId) ? row.pageId : OTHER
      own.set(key, [...(own.get(key) ?? []), row])
    }
    return [...pages.map((page) => ({ key: page.pageId, page })), { key: OTHER, page: null }].flatMap(({ key, page }) => {
      const pageRows = own.get(key)
      return pageRows ? [{ key, page, rows: pageRows }] : []
    })
  }, [rows, pages])

  // A clip that isn't read aloud needs nothing.
  const readIds = useMemo(() => new Set(rows.filter((row) => row.state !== "muted").map((row) => row.id)), [rows])
  const hasRow = useCallback(({ identity }: OutputStatus) => readIds.has(identity.id), [readIds])
  const review = useStageReview(label, "speech", { language, voiceSlot: slot, shows: hasRow })
  // With a type picked, the list under the page and its buttons are about that type only.
  const typeIds = useMemo(() => new Set(typeRows.filter((row) => row.state !== "muted").map((row) => row.id)), [typeRows])
  const ofType = useCallback(({ identity }: OutputStatus) => typeIds.has(identity.id), [typeIds])
  const typeReview = useStageReview(label, "speech", { language, voiceSlot: slot, shows: ofType })
  const { byKey, isWriting } = review
  const outputsOf = useCallback(
    (id: string): ClipOutputs => ({ speech: byKey.get(outputKey("preparation", id)), audio: byKey.get(outputKey("audio", id)), timing: byKey.get(outputKey("timestamps", id)) }),
    [byKey],
  )
  const needOf = useCallback((row: SpeechRow) => (row.state === "muted" ? null : clipNeedOf(outputsOf(row.id), !!row.audio)), [outputsOf])

  const textReason = useReasonWords({ missing: t`No audio` })
  const timingReason = useReasonWords({ changed: t`Timing out of sync`, missing: t`No word timing` })
  const reasonWords = ({ reason, part, output }: ClipNeed, failed: boolean) =>
    failed && reason === "missing" ? t`Couldn't make audio` : part === "audio" && reason === "edit" && output?.manual ? t`Check your recording` : (part === "timing" ? timingReason : textReason)(reason)
  const markKind = ({ reason, part }: ClipNeed, failed: boolean): MarkKind => (reason !== "missing" || part === "timing" ? "check" : failed ? "failed" : "missing")

  const matches = useCallback(
    (row: SpeechRow) =>
      (type === "all" || row.category === type) &&
      matchesFilter(row, activeFilter) &&
      (!query || row.text.toLocaleLowerCase().includes(query) || (!isBase && row.baseText.toLocaleLowerCase().includes(query)) || (speechById.get(row.id)?.speechText ?? "").toLocaleLowerCase().includes(query)),
    [type, matchesFilter, activeFilter, query, speechById, isBase],
  )

  const making = t`Making audio…`
  /** What is being done to a clip now, in words. */
  const busyWords = (row: SpeechRow): string | null => {
    if (busy.generating === row.id || row.state === "waiting") return making
    if (busy.uploading === row.id) return t`Uploading…`
    if (busy.transcribing === row.id) return t`Timing…`
    const { audio: recording, timing } = outputsOf(row.id)
    return row.state !== "muted" && [recording, timing].some((output) => output && isWriting(output)) ? making : null
  }
  const groupsOf = (keep: (row: SpeechRow) => boolean): BookPageGroup[] =>
    byPage.flatMap(({ key, page, rows: pageRows }) => {
      const shownRows = pageRows.filter(keep)
      if (shownRows.length === 0) return []
      const items = shownRows.map((row): PageItem => {
        const need = needOf(row)
        const failed = row.state === "failed"
        const now = busyWords(row)
        const tag = rowTag(row.id)
        return {
          key: row.id,
          placeId: placeIdOf(row.id),
          // Review doesn't know this clip yet: its row still offers to make it, but Update wouldn't.
          need: !need?.output ? null : { text: tag ? `${i18n._(tag)}. ${row.text}` : row.text, mark: now ? { kind: "busy", words: now } : { kind: markKind(need, failed), words: reasonWords(need, failed) } },
        }
      })
      const number = page?.pageNumber ?? null
      const clips = t`${plural(items.length, { one: "# clip", other: "# clips" })}`
      const skipped = shownRows.filter((row) => row.state === "muted").length
      return [
        {
          key,
          page,
          title: !page ? t`Not on a page` : pageWords.page(page),
          short: number === null ? "—" : String(number),
          sub: skipped > 0 ? t`${clips} · ${skipped} skipped` : clips,
          marks: marksOf(items, {
            failed: (count) => t`${plural(count, { one: "# failed", other: "# failed" })}`,
            check: toCheckWords,
            missing: noAudioWords,
            busy: () => making,
          }),
          items,
        },
      ]
    })
  const toCheckWords = (count: number) => t`${plural(count, { one: "# to check", other: "# to check" })}`
  const noAudioWords = (count: number) => t`${plural(count, { one: "# no audio", other: "# no audio" })}`
  // `groupsOf` reads what these list; a playing clip changes none of them.
  const deps = [byPage, outputsOf, review.updating, review.writing, needOf, busy.generating, busy.uploading, busy.transcribing, i18n.locale]
  const groups = useMemo(() => (loading ? null : groupsOf(matches)), [loading, matches, ...deps])
  const needs = useMemo(() => (loading ? [] : groupsOf((row) => type === "all" || row.category === type)), [loading, type, ...deps])
  const shownClips = groups?.reduce((sum, group) => sum + group.items.length, 0) ?? 0
  const shownPages = groups?.filter((group) => group.page).length ?? 0
  const needCount = needs.reduce((sum, group) => sum + group.items.filter((item) => item.need).length, 0)

  // --- What the rows share (stable while a clip plays) ---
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
  const { toggle: togglePlay, seek, stop, currentId } = player
  const toggleSkip = exclusions.toggle
  const saveSpeech = speech.save
  const generate = audio.generate.mutate
  const transcribe = audio.transcribe.mutate
  const timestampsById = audio.timestampsById
  const actions = useMemo<ClipActions>(
    () => ({
      onPlay: (row) => {
        if (row.audio) togglePlay(row.id, getAudioUrl(label, audioFolder, row.audio.fileName, row.audio.cacheKey))
      },
      onPlayOriginal: (row) => {
        if (row.baseAudio) togglePlay(originalKey(row.id), getAudioUrl(label, baseAudioFolder, row.baseAudio.fileName, row.baseAudio.cacheKey))
      },
      onSeek: seek,
      onToggleSkip: (id) => {
        if (currentId() === id) stop()
        numbers.readAgain(id)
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
      onRetrySave: () => speech.source.retry?.(),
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
    [togglePlay, seek, stop, currentId, label, audioFolder, baseAudioFolder, toggleSkip, speechById, saveSpeech, speech.undo, speech.source, generate, transcribe, timestampsById],
  )
  const playing = player.state
  const playOf = (id: string): ClipPlay =>
    playing.id === id
      ? { active: true, playing: playing.playing, duration: playing.duration, failed: false, clock: player.clock }
      : playing.failedId === id
        ? { ...IDLE_PLAY, failed: true }
        : IDLE_PLAY

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.currentTarget.value = ""
    if (file && fileFor.current) onUpload(fileFor.current, file)
  }

  // --- Header ---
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
    // Only "See all" turns this one on; its chip turns it off.
    ...(activeFilter === "numbers" ? [{ value: "numbers" as const, label: t`Page numbers`, count: countOf("numbers") }] : []),
  ]

  // What each language still needs, for the picker.
  const { madeWith } = model
  const choices = useMemo<Choice<string>[]>(() => {
    const needing = new Map<string, Map<string, "check" | "missing">>()
    for (const output of catalog?.outputs ?? []) {
      const { kind, id, language: code, voiceSlot } = output.identity
      if ((kind !== "audio" && kind !== "timestamps") || !code || output.excluded || !readIds.has(id) || !needsAttention(output) || (voiceSlot && voiceSlot !== slot)) continue
      const own = needing.get(localeKey(code)) ?? new Map<string, "check" | "missing">()
      if (kind === "audio" && output.missing) own.set(id, "missing")
      else if (!own.has(id)) own.set(id, "check")
      needing.set(localeKey(code), own)
    }
    return model.languages.map((code) => {
      const own = [...(needing.get(localeKey(code))?.values() ?? [])]
      const check = own.filter((kind) => kind === "check").length
      const missingHere = own.length - check
      const marks: PageMark[] = []
      if (check > 0) marks.push({ kind: "check", words: toCheckWords(check) })
      if (missingHere > 0) marks.push({ kind: "missing", words: noAudioWords(missingHere) })
      return { value: code, name: languageName(code, i18n.locale), short: code.toUpperCase(), detail: madeWith(code), marks, settled: catalog ? t`All audio made` : undefined }
    })
  }, [catalog, readIds, slot, model.languages, madeWith, i18n.locale, t])
  const voiceChoices: Choice<typeof slot>[] = [
    { value: "primary", name: voices.primary.name ? t`Main · ${voices.primary.name}` : t`Main voice`, short: voices.primary.name || undefined, detail: voices.primary.model ?? undefined },
    { value: "secondary", name: voices.secondary.name ? t`Second · ${voices.secondary.name}` : t`Second voice`, short: voices.secondary.name || undefined, detail: voices.secondary.model ?? undefined },
  ]
  const picker = (
    <>
      {model.languages.length > 0 && (
        <ChoicePicker
          choices={choices}
          value={language}
          ariaLabel={t`Language to listen to`}
          onChange={(code) => {
            model.setLanguage(code)
            setFilter("all")
            setType("all")
          }}
        />
      )}
      {voices.hasSecondary && <ChoicePicker choices={voiceChoices} value={slot} heading={<Trans>Voice</Trans>} ariaLabel={t`Narrator voice`} onChange={model.setSlot} />}
      {!loading && <TextTypePicker rows={rows} value={type} onChange={setType} />}
    </>
  )

  const makeAgain = t`Make audio again`
  const copy: NeedYouCopy = {
    title: t`${plural(needCount, { one: "# clip needs you", other: "# clips need you" })}`,
    updating: (count) => t`${plural(count, { one: "Making audio for # clip…", other: "Making audio for # clips…" })}`,
    updated: (count) => t`${plural(count, { one: "# clip was made.", other: "# clips were made." })}`,
    settled: type === "all" ? undefined : t`Nothing left to check in this type of text`,
    replaceTitle: (count) => t`${plural(count, { one: "Replace your edit and make its audio again?", other: "Replace your # edits and make their audio again?" })}`,
    again: makeAgain,
  }
  const wordsFor = (row: SpeechRow, need: ClipNeed | null): ItemStateCopy => {
    const { speech: wording, audio: recording } = outputsOf(row.id)
    // Making the audio again also replaces the person's own recording: the question has to say so.
    const recorded = !!recording?.manual && need?.part !== "timing"
    const reworded = wording?.manual ? t`The voice gets a new wording in place of yours, and the audio is made again.` : t`The voice gets a new wording, and the audio is made again.`
    const replaced = [need?.part === "speech" && (!recorded || wording?.manual) && reworded, recorded && t`New audio replaces your recording.`].filter(Boolean).join(" ")
    return {
      reason: need ? reasonWords(need, row.state === "failed") : "",
      mark: need ? markKind(need, row.state === "failed") : undefined,
      make: need?.part === "timing" ? t`Add word timing` : t`Make audio`,
      again: need?.part === "timing" ? t`Time again` : makeAgain,
      replaceBody: need?.part === "timing" ? t`New word timing replaces yours.` : replaced,
      keep: recorded && need?.part === "audio" ? t`Keep my recording` : undefined,
      replaceTitle: recorded && !(need?.part === "speech" && wording?.manual) ? t`Replace your recording?` : undefined,
    }
  }

  const showAll = useCallback(() => {
    setSearch("")
    setFilter("all")
    setType("all")
  }, [])

  const placeOf = useMemo(() => {
    const map = new Map<string, { row: SpeechRow; number: number | null; index: number; count: number }>()
    for (const { page, rows: pageRows } of byPage) pageRows.forEach((row, index) => map.set(row.id, { row, number: page?.pageNumber ?? null, index: index + 1, count: pageRows.length }))
    return map
  }, [byPage])
  const baseHasAudio = useMemo(() => rows.some((row) => row.baseAudio), [rows])
  const renderItem = (id: string, selected: boolean, select: (key: string) => void) => {
    const found = placeOf.get(id)
    if (!found) return null
    const { row, index, count } = found
    const need = needOf(row)
    return (
      <ClipRow
        key={`${language}:${slot}:${id}`}
        label={label}
        rowKey={id}
        row={row}
        index={index}
        count={count}
        language={language}
        selected={selected}
        onSelect={select}
        outputs={outputsOf(id)}
        need={need}
        review={review}
        words={wordsFor(row, need)}
        speech={speechById.get(id)}
        timestamps={timestampsById[id]}
        play={playOf(id)}
        original={isBase || !row.baseText.trim() ? undefined : { play: playOf(originalKey(id)), duration: model.baseDurations.get(id) ?? 0, silent: !baseHasAudio || row.state === "muted" || isAnswerEntry(id) }}
        looksLikePageNumber={asked.has(id)}
        skipLockedReason={skipLockedReason(id)}
        ability={ability}
        error={audio.errorFor(id)}
        busy={busyWords(row)}
        save={speech.rows.get(id)?.state}
        actions={actions}
      />
    )
  }

  const timingPlace = timingFor ? placeOf.get(timingFor) : undefined
  const timing = timingFor ? timestampsById[timingFor] : undefined

  return (
    <BookPageScreen
      stepProps={stepProps}
      def={{
        stage: "speech",
        scope: `${language}:${slot}`,
        header: {
          title: getStageLabelI18n("speech"),
          help: pageByPageHelp,
          search: { value: search, onChange: setSearch, placeholder: t`Search clips`, matches: query ? { shown: shownClips, total: rows.length } : undefined },
          searchWidth: 200,
          picker,
          chips: { options: chips, value: activeFilter === "all" ? null : activeFilter, onChange: (next) => setFilter(next ?? "all"), ariaLabel: t`Show clips` },
          actions: !loading && missing > 0 && (
                <HeaderButton
                  main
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
            <AgainButton stage="speech" review={review} tip={makeAgain} run={again.run} disabled={!again.canRun}>
              <Trans>Make audio again</Trans>
            </AgainButton>
          ),
          after: versionPicker,
          menu: loading ? undefined : bulk.items,
          menuNote: loading ? undefined : bulk.note,
        },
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
        groups,
        needs,
        summary: loading ? null : (
          <>
            <span className="block truncate leading-4">{t`${plural(shownPages, { one: "# page", other: "# pages" })} · ${plural(shownClips, { one: "# clip", other: "# clips" })}`}</span>
            {readyLength !== null && <span className="block truncate leading-4">{formatLength(readyLength)}</span>}
          </>
        ),
        listLabel: t`Pages with clips`,
        onShowAll: showAll,
        review,
        listReview: typeReview,
        copy,
        question: loading ? null : (
          <PageNumbersQuestion
            numbers={numbers}
            seeing={activeFilter === "numbers"}
            onSee={() => {
              showAll()
              setFilter("numbers")
            }}
            onMute={() => {
              if (filter === "numbers") setFilter("all")
              numbers.mute()
            }}
            disabled={ability.locked}
            disabledReason={ability.lockReason}
          />
        ),
        incomplete: tabCounts.missing + tabCounts.failed > 0 || asked.size > 0 || numbers.muted > 0,
        renderItem,
        empty: (
          <NoMatches
            query={search}
            noun={t`clips`}
            total={rows.length}
            filtered={activeFilter !== "all" || type !== "all"}
            reason={
              type !== "all" ? undefined : activeFilter === "adjusted"
                ? t`The voice reads every text as written.`
                : activeFilter === "skipped"
                  ? t`Every clip is read aloud.`
                  : activeFilter === "edited"
                    ? t`You haven't changed what the voice says yet.`
                    : undefined
            }
            onClear={showAll}
          />
        ),
        noPage: <Trans>These clips come from the quizzes and the glossary, so there is no book page to show.</Trans>,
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
                    {timingPlace
                      ? timingPlace.number !== null
                        ? t`Page ${timingPlace.number} · ${clipName(i18n, timingPlace.index, timingPlace.count)}`
                        : clipName(i18n, timingPlace.index, timingPlace.count)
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
                    columns={2}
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
