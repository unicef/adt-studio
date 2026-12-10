import { useCallback, useMemo, useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import type { WordTimestamp } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { isEasyReadEntry, type CatalogCategory } from "@/components/pipeline/stages/languages/lib/catalog-entries"
import { cn } from "@/lib/utils"
import { StepFilterTabs, type StepFilterOption } from "../../shared/StepFilterTabs"
import type { StepProps } from "../../shared/types"
import { NoMatches } from "../../shared/list/NoMatches"
import type { StepNote } from "../../shared/notes/NoteRow"
import { ResultsScreen } from "../../shared/results/ResultsScreen"
import { PairRow, PAIR_EM } from "../../shared/results/ItemCard"
import { ScopeSwitch } from "../../shared/results/ResultsToolbar"
import type { StageResultsDef } from "../../shared/results/types"
import { OptionMenu } from "../../translate/results/OptionMenu"
import { useStableMembership } from "../../translate/results/useStableMembership"
import { SpeechClipRow, type ClipAbility } from "../SpeechClipRow"
import type { SpeechBusyIds } from "../SpeechClipList"
import { filterRows, matchesClip, type ClipFilter, type SpeechRow } from "../speechRows"
import { languageName } from "../languageName"
import { useClipLabels } from "../useClipLabels"
import type { useSpeechModel } from "../useSpeechModel"

const keyOf = (row: SpeechRow) => row.id

export interface ReadAloudResultsProps {
  stepProps: StepProps
  model: ReturnType<typeof useSpeechModel>
  loading: boolean
  ability: ClipAbility
  busy: SpeechBusyIds
  notes: StepNote[]
  again: { run: () => void; canRun: boolean; reason?: string | null }
  failedCount: number
  onUpload: (textId: string, file: File) => void
  onSaveTimestamps: (textId: string, words: WordTimestamp[], duration: number) => void
  dialogs: ReactNode
}

/**
 * Read aloud in lab `resultsview` a / b (results design §3.3, §4.1): two-text rows scoped to one language
 * (the toolbar scope switch replaces the language rail), filters in one row of tabs plus Type and Voice
 * menus. A: the selected clip's player, word timing, spoken text and actions in the pane. B: every clip
 * open in its row, plus the progress side card from 1700 px.
 */
export function ReadAloudResults({ stepProps, model, loading, ability, busy, notes, again, failedCount, onUpload, onSaveTimestamps, dialogs }: ReadAloudResultsProps) {
  const { label, plugin, pages } = stepProps
  const { t, i18n } = useLingui()
  const labels = useClipLabels()
  const { language, baseLanguage, rows, counts, audio, exclusions, slot, voices } = model
  const [clip, setClip] = useState<ClipFilter>("all")
  const [category, setCategory] = useState<CatalogCategory>("all")
  const [pageScope, setPageScope] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [playing, setPlaying] = useState<{ textId: string; time: number } | null>(null)
  const handleTime = useCallback((textId: string, time: number) => setPlaying({ textId, time }), [])
  const handlePlaying = useCallback(
    (textId: string, isPlaying: boolean) => setPlaying((current) => (isPlaying ? { textId, time: 0 } : current?.textId === textId ? null : current)),
    [],
  )

  const activeClip: ClipFilter = clip === "failed" && counts.failed === 0 ? "all" : clip
  const base = useMemo(() => filterRows(rows, { clip: "all", category, pageId: pageScope, search }), [rows, category, pageScope, search])
  const matching = useMemo(() => base.filter((row) => matchesClip(row, activeClip)), [base, activeClip])
  const shown = useStableMembership(base, matching, `${language}|${slot}|${activeClip}|${category}|${pageScope}|${search}`, keyOf)
  const tabCounts = useMemo(() => {
    const out = { all: base.length, missing: 0, failed: 0, muted: 0 }
    for (const row of base) {
      if (matchesClip(row, "missing")) out.missing += 1
      if (row.state === "failed") out.failed += 1
      if (row.state === "muted") out.muted += 1
    }
    return out
  }, [base])

  const pageById = useMemo(() => new Map(pages.map((page) => [page.pageId, page])), [pages])
  const pageNumberOf = useCallback((id: string | null) => (id ? (pageById.get(id)?.pageNumber ?? null) : null), [pageById])
  const pagesWithClips = useMemo(() => {
    const used = new Set(rows.map((row) => row.pageId))
    return pages.filter((page) => used.has(page.pageId))
  }, [pages, rows])
  const viaCategory = t`Muted by a content type switch in the Speech settings`
  const viaSource = t`Muted with its source text. Unmute that row instead.`
  const currentName = languageName(language, i18n.locale)
  const baseName = languageName(baseLanguage, i18n.locale)

  const clipRow = (row: SpeechRow, open: boolean) => {
    const exclusion = exclusions.exclusionFor(row.id)
    const lockReason = exclusion.byCategory ? viaCategory : exclusion.byId && isEasyReadEntry(row.id) && !exclusions.excludedIdSet.has(row.id) ? viaSource : undefined
    const isPlaying = playing?.textId === row.id
    return (
      <div className={cn("size-full min-h-0", open ? "overflow-y-auto overscroll-contain" : "")}>
        <SpeechClipRow
          row={row}
          label={label}
          language={language}
          baseLanguage={baseLanguage}
          baseLanguageName={baseName}
          hex={plugin.hex}
          pageNumber={pageNumberOf(row.pageId)}
          speechEntry={model.speechById.get(row.id)}
          timestamps={audio.timestampsById[row.id]}
          exclusion={exclusion}
          muteLockedReason={lockReason}
          compare={!open && !model.isBase}
          isPlaying={isPlaying}
          playbackTime={isPlaying && playing ? playing.time : 0}
          error={audio.errorFor(row.id)}
          ability={ability}
          isGenerating={busy.generating === row.id}
          isUploading={busy.uploading === row.id}
          isTranscribing={busy.transcribing === row.id}
          isSavingTimestamps={busy.savingTimestamps === row.id}
          onToggleMute={exclusions.toggle}
          onGenerate={audio.generate.mutate}
          onUpload={onUpload}
          onTranscribe={audio.transcribe.mutate}
          onSaveTimestamps={onSaveTimestamps}
          onPlaybackTime={handleTime}
          onPlayingChange={handlePlaying}
        />
      </div>
    )
  }

  const scopeOptions = model.languages.map((code) => ({
    value: code,
    label: code === baseLanguage ? <Trans>{languageName(code, i18n.locale)} book</Trans> : languageName(code, i18n.locale),
    count: model.audioCount(code),
  }))
  const changeLanguage = (code: string) => {
    model.setLanguage(code)
    setClip("all")
    setPageScope(null)
  }
  const tabs: StepFilterOption<ClipFilter>[] = [
    { value: "all", label: t`All`, count: tabCounts.all },
    { value: "missing", label: t`No audio`, count: tabCounts.missing },
    ...(counts.failed > 0 ? [{ value: "failed" as const, label: t`Failed`, count: tabCounts.failed, tone: "attention" as const }] : []),
    { value: "muted", label: t`Not read aloud`, count: tabCounts.muted },
  ]
  const typeOptions = [...model.categories.entries()]
    .filter(([key, count]) => key === "all" || count > 0)
    .map(([key, count]) => ({ value: key, label: key === "all" ? t`All types` : labels.category(key), count }))
  const voiceOptions = [
    { value: "primary" as const, label: voices.primary.name ? t`Main · ${voices.primary.name}` : t`Main voice` },
    { value: "secondary" as const, label: voices.secondary.name ? t`Second · ${voices.secondary.name}` : t`Second voice` },
  ]

  const sideCard = (
    <div className="flex flex-col gap-4 rounded-2xl border bg-card p-5">
      <p className="text-[13px] font-semibold text-foreground">
        <Trans>Clips per language</Trans>
      </p>
      <ul className="flex flex-col gap-3">
        {model.languages.map((code) => {
          const done = model.audioCount(code)
          const total = Math.max(done, code === language ? counts.total : done)
          return (
            <li key={code} className="flex flex-col gap-1">
              <button type="button" onClick={() => changeLanguage(code)} className="flex items-center justify-between text-left text-[12.5px] text-foreground hover:underline">
                <span className={cn(code === language && "font-semibold")}>{languageName(code, i18n.locale)}</span>
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{code === language ? t`${done} of ${counts.total}` : done}</span>
              </button>
              <span aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full bg-[color:var(--chrome-hex)]" style={{ width: `${total > 0 ? (done / total) * 100 : 0}%` }} />
              </span>
            </li>
          )
        })}
      </ul>
      {counts.missing + counts.failed > 0 && (
        <button type="button" onClick={() => setClip(counts.failed > 0 ? "failed" : "missing")} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-[12.5px] text-foreground hover:bg-muted">
          <span aria-hidden className={cn("size-2 rounded-full", counts.failed > 0 ? "bg-[#d97706] dark:bg-[#fbbf24]" : "border-[1.5px] border-muted-foreground/70")} />
          {t`${plural(counts.missing + counts.failed, { one: "# clip has no audio", other: "# clips have no audio" })}`}
        </button>
      )}
    </div>
  )

  const def: StageResultsDef<SpeechRow> = {
    slug: plugin.slug,
    hex: plugin.hex,
    layout: "pairs",
    title: getStageLabelI18n("speech"),
    count: t`${plural(counts.total, { one: "# clip", other: "# clips" })}`,
    help: {
      title: t`How read aloud works`,
      body: t`Every text in the book was turned into speech in each language. Play a clip to check it, replace it with your own recording, or leave a text unread. Edit what is read when a word is said wrong, then create that clip again.`,
    },
    search: { value: search, onChange: setSearch, placeholder: t`Search spoken text…`, matches: search.trim() ? { shown: shown.length, total: rows.length } : undefined },
    status: {
      streams: true,
      finished: {
        fact: t`${plural(counts.ready, { one: "# clip recorded", other: "# clips recorded" })}`,
        hint: t`Listen to a few before you publish.`,
        again: { label: <Trans>Record again</Trans>, run: again.run, disabled: !again.canRun },
      },
      notes,
      outcome: {
        pages,
        retry: { run: again.run, canRun: again.canRun, reason: again.reason },
        onShowFailed: () => setClip("failed"),
        onOpenPage: setPageScope,
        failedItems: failedCount,
      },
    },
    toolbarLeft: (
      <>
        {model.languages.length <= 4 ? (
          <ScopeSwitch options={scopeOptions} value={language} onChange={changeLanguage} ariaLabel={t`Language`} />
        ) : (
          <OptionMenu options={scopeOptions} value={language} onChange={changeLanguage} ariaLabel={t`Language`} tinted />
        )}
        <StepFilterTabs options={tabs} value={activeClip} onChange={setClip} ariaLabel={t`Show clips`} accent={plugin.hex} />
      </>
    ),
    toolbarRight: (
      <>
        {typeOptions.length > 2 && <OptionMenu label={<Trans>Type</Trans>} options={typeOptions} value={category} onChange={setCategory} ariaLabel={t`Type of text`} />}
        {voices.hasSecondary && <OptionMenu label={<Trans>Voice</Trans>} options={voiceOptions} value={slot} onChange={model.setSlot} ariaLabel={t`Narrator voice`} />}
      </>
    ),
    goToPage: {
      pages: pagesWithClips,
      onJump: (page) => setPageScope(page.pageId),
      scope: pageScope ? { pageNumber: pageNumberOf(pageScope) ?? 0 } : null,
      onClearScope: () => setPageScope(null),
    },
    toolbarCount: t`${shown.length} of ${rows.length}`,
    items: loading ? null : shown,
    skeletonCount: 14,
    keyOf,
    pageOf: (row) => row.pageId,
    ariaLabel: t`Clips in ${currentName}`,
    rowEm: PAIR_EM,
    cardRowEm: 11,
    renderItem: (row, { selected }) => {
      const page = pageNumberOf(row.pageId)
      const state = labels.state(row.state)
      return (
        <PairRow
          where={page != null ? t`p. ${page}` : labels.category(row.category)}
          left={model.isBase ? labels.category(row.category) : row.baseText}
          right={row.text || <span className="text-muted-foreground italic">{t`No text in this language yet`}</span>}
          dot={row.state === "failed" ? "attention" : row.state === "missing" || row.state === "waiting" ? "missing" : null}
          leftOut={row.state === "muted"}
          meta={state ? <span className={cn("text-[0.78em] whitespace-nowrap", row.state === "failed" ? "text-[#b45309] dark:text-[#fbbf24]" : "text-muted-foreground")}>{state}</span> : null}
          selected={selected}
        />
      )
    },
    renderSkeleton: () => <PairRow skeleton />,
    renderCard: (row) => clipRow(row, true),
    renderCardSkeleton: () => <PairRow skeleton />,
    renderPane: (row) => (
      <section className="flex size-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card">
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 [scrollbar-width:thin]">{clipRow(row, false)}</div>
      </section>
    ),
    noMatches: (
      <NoMatches
        query={search}
        noun={t`clips`}
        total={rows.length}
        filtered={activeClip !== "all" || category !== "all" || !!pageScope}
        reason={activeClip === "missing" ? t`Every clip has audio.` : activeClip === "muted" ? t`Every text is read aloud.` : activeClip === "failed" ? t`No failed clips left.` : undefined}
        onClear={() => {
          setSearch("")
          setClip("all")
          setCategory("all")
          setPageScope(null)
        }}
      />
    ),
    sideCard,
    save: {
      saving: audio.upload.isPending || audio.saveTimestamps.isPending || exclusions.isSaving,
      saveError: (audio.saveTimestamps.error as Error | null) ?? null,
    },
    extra: dialogs,
  }
  return <ResultsScreen stepProps={stepProps} def={def} />
}
