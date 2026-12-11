import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Languages, MapPin } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { cn } from "@/lib/utils"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { useVariant } from "@/components/app/lab/variants"
import type { CatalogCategory } from "@/components/pipeline/stages/languages/lib/catalog-entries"
import { useStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { useRerunConfirm } from "@/components/app/screens/pipeline/runs/useRerunConfirm"
import { useStageRerun } from "@/components/app/screens/pipeline/runs/useStageRerun"
import { StepFilterTabs, type StepFilterOption } from "../../shared/StepFilterTabs"
import type { StepProps } from "../../shared/types"
import { NoMatches } from "../../shared/list/NoMatches"
import type { StepNote } from "../../shared/notes/NoteRow"
import { ResultsScreen } from "../../shared/results/ResultsScreen"
import { PairRow, PAIR_EM } from "../../shared/results/ItemCard"
import { ScopeSwitch } from "../../shared/results/ResultsToolbar"
import type { SaveSource } from "../../shared/results/SaveTick"
import type { StageResultsDef } from "../../shared/results/types"
import { ReviewInline } from "../review/ReviewInline"
import { matchesReviewFilter, needsAttention, type ReviewItem } from "../review/reviewState"
import { useTranslationReview } from "../review/useTranslationReview"
import { languageName } from "../languageName"
import {
  buildRows,
  CATEGORY_KEYS,
  countTranslated,
  filterRows,
  isBaseLanguage,
  isUntranslated,
  NO_FILTER,
  sourceEntriesOf,
  type TranslateRow,
} from "../translateState"
import { TranslateField } from "../TranslateField"
import { usePlaceLabel } from "../usePlaceLabel"
import type { useTranslateData } from "../useTranslateData"
import { useTranslationSave, type TranslationSave } from "../useTranslationSave"
import { OptionMenu } from "./OptionMenu"
import { useStableMembership } from "./useStableMembership"

type LookFilter = "all" | "needs-look" | "untranslated" | "checked" | "kept"

const keyOf = (row: TranslateRow) => row.id

/** The header tick for Languages: `useTranslationSave` saves on blur and keeps the previous text for Undo. */
export function useTranslationSaveSource(save: TranslationSave): SaveSource {
  const last = useRef<{ id: string; at: number } | null>(null)
  const [lastSaved, setLastSaved] = useState<{ id: string; at: number } | null>(null)
  useEffect(() => {
    for (const [id, row] of save.rows) {
      if (row.state !== "saved") continue
      if (last.current?.id === id) continue
      last.current = { id, at: Date.now() }
      setLastSaved(last.current)
    }
  }, [save.rows])
  const saving = [...save.rows.values()].some((row) => row.state === "saving")
  const failedId = [...save.rows.entries()].find(([, row]) => row.state === "failed")?.[0] ?? null
  const { undo, retry } = save
  const lastChange = useMemo(
    () => (lastSaved && save.rows.get(lastSaved.id)?.state === "saved" ? { at: lastSaved.at, kind: "saved" as const, undo: () => undo(lastSaved.id) } : null),
    [lastSaved, save.rows, undo],
  )
  return useMemo(
    () => ({ saving, saveError: save.error, lastChange, retry: failedId ? () => retry(failedId) : undefined }),
    [saving, save.error, lastChange, failedId, retry],
  )
}

/** The pane for one text (A): book text, translation, the review's suggestion, other languages, its neighbours. */
function TextPane({
  row,
  place,
  language,
  languageLabel,
  sourceLabel,
  isBase,
  locked,
  save,
  review,
  applied,
  accepting,
  hex,
  others,
  neighbours,
  onApplySuggestion,
  onAcceptAnyway,
  onPageScope,
}: {
  row: TranslateRow
  place: string
  language: string
  languageLabel: string
  sourceLabel: string
  isBase: boolean
  locked: boolean
  save: TranslationSave
  review: ReviewItem | undefined
  applied: boolean
  accepting: boolean
  hex: string
  others: Array<{ code: string; name: string; text: string }>
  neighbours: TranslateRow[]
  onApplySuggestion: (id: string, text: string, previous: string) => void
  onAcceptAnyway: (id: string) => void
  onPageScope: ((pageId: string) => void) | null
}) {
  const { t } = useLingui()
  const heading = "text-[0.78em] font-semibold tracking-wide text-muted-foreground uppercase"
  return (
    <section className="flex size-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-foreground">{place}</span>
        {row.pageId && onPageScope && (
          <button
            type="button"
            onClick={() => row.pageId && onPageScope(row.pageId)}
            className="flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[12px] font-medium text-foreground hover:bg-muted"
          >
            <MapPin aria-hidden className="size-3.5" />
            <Trans>Only this page</Trans>
          </button>
        )}
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4 [scrollbar-width:thin]">
        {!isBase && (
          <div className="flex flex-col gap-1.5">
            <h3 className={heading}>{sourceLabel}</h3>
            <p dir="auto" className="text-[1em] leading-relaxed whitespace-pre-wrap text-muted-foreground">
              {row.source}
            </p>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <h3 className={heading}>{languageLabel}</h3>
          {row.readOnly ? (
            <p dir="auto" className="text-[1em] leading-relaxed whitespace-pre-wrap">
              {row.target}
            </p>
          ) : (
            <TranslateField
              key={row.id}
              value={row.target}
              ariaLabel={t`Translation of ${place}`}
              placeholder={t`Not translated yet`}
              disabled={locked}
              lang={language}
              onCommit={(text) => save.save(row.id, text, row.target)}
              className="min-h-[5em] rounded-lg border bg-background text-[1em]"
            />
          )}
          {row.readOnly && (
            <p className="text-[0.85em] text-muted-foreground">
              <Trans>Easy Read text is written in the Easy Read step.</Trans>
            </p>
          )}
        </div>
        {review && !isBase && (
          <div className="flex flex-col gap-1.5">
            <h3 className={heading}>
              <Trans>Review</Trans>
            </h3>
            <ReviewInline
              item={review}
              hex={hex}
              applied={applied}
              accepting={accepting}
              locked={locked}
              onApply={(text) => onApplySuggestion(row.id, text, row.target)}
              onAcceptAnyway={() => onAcceptAnyway(row.id)}
            />
          </div>
        )}
        {others.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <h3 className={heading}>
              <Trans>Same text in other languages</Trans>
            </h3>
            <dl className="flex flex-col gap-1.5">
              {others.map((other) => (
                <div key={other.code} className="grid grid-cols-[7em_minmax(0,1fr)] gap-2 text-[0.92em]">
                  <dt className="truncate text-muted-foreground">{other.name}</dt>
                  <dd dir="auto" lang={other.code} className={cn("line-clamp-3", !other.text && "text-muted-foreground italic")}>
                    {other.text || t`Not translated yet`}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        {neighbours.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <h3 className={heading}>
              <Trans>Next to it in the book</Trans>
            </h3>
            <ul className="flex flex-col gap-1.5">
              {neighbours.map((neighbour) => (
                <li key={neighbour.id} dir="auto" className="line-clamp-2 border-l-2 pl-2 text-[0.9em] text-muted-foreground">
                  {neighbour.source}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
}

/** B: one open row, the translation editable in place (fixed height, so saving never moves a row). */
function OpenRow({
  row,
  place,
  where,
  language,
  locked,
  save,
  review,
}: {
  row: TranslateRow
  place: string
  where: string
  language: string
  locked: boolean
  save: TranslationSave
  review: ReviewItem | undefined
}) {
  const { t } = useLingui()
  const look = review && needsAttention(review)
  return (
    <div className="grid size-full grid-cols-[6em_minmax(0,1fr)_minmax(0,1fr)] items-start gap-[0.9em] rounded-[10px] border bg-card px-[0.85em] py-[0.6em] hover:border-foreground/20">
      <span className="flex items-center gap-1.5 pt-1 font-mono text-[0.75em] text-muted-foreground">
        {look && <span aria-hidden className="size-2 shrink-0 rounded-full bg-[#d97706] dark:bg-[#fbbf24]" />}
        {isUntranslated(row) && !look && <span aria-hidden className="size-2 shrink-0 rounded-full border-[1.5px] border-muted-foreground/70" />}
        <span title={place} className="truncate">
          {where}
        </span>
      </span>
      <p dir="auto" className="line-clamp-4 pt-1 text-[0.92em] leading-snug text-muted-foreground">
        {row.source}
      </p>
      <div className="h-full min-h-0 overflow-y-auto">
        {row.readOnly ? (
          <p dir="auto" className="text-[0.92em] leading-snug">
            {row.target}
          </p>
        ) : (
          <TranslateField
            value={row.target}
            ariaLabel={t`Translation of ${place}`}
            placeholder={t`Not translated yet`}
            disabled={locked}
            lang={language}
            onCommit={(text) => save.save(row.id, text, row.target)}
            className="text-[0.92em]"
          />
        )}
      </div>
    </div>
  )
}

/**
 * Languages in lab `resultsview` a / b (results design §3.3, §4.1): two-text rows scoped to one language
 * (toolbar scope switch instead of the language rail), the pane with the text's translation, review,
 * other languages and neighbours (A), or rows with the translation open (B) plus a side card from 1700 px.
 */
export function LanguagesResults({ stepProps, data, done, loading }: { stepProps: StepProps; data: ReturnType<typeof useTranslateData>; done: boolean; loading: boolean }) {
  const { label, plugin, pages } = stepProps
  const { t, i18n } = useLingui()
  const friendly = useVariant("features") === "suggested"
  const { languages, baseLanguage, easyRead, catalog } = data
  const [active, setActive] = useState<string | null>(null)
  const [look, setLook] = useState<LookFilter>("all")
  const [category, setCategory] = useState<CatalogCategory>("all")
  const [search, setSearch] = useState("")
  const [pageScope, setPageScope] = useState<string | null>(null)

  const language = active ?? languages.find((code) => !isBaseLanguage(code, baseLanguage)) ?? languages[0] ?? ""
  const isBase = isBaseLanguage(language, baseLanguage)
  const save = useTranslationSave(label, language, isBase)
  const saveSource = useTranslationSaveSource(save)
  const rerun = useStageRerun(label, "translate")
  const confirm = useRerunConfirm("translate", rerun)
  const locked = useStageActivity("translate").isActive

  const rows = useMemo(() => buildRows(catalog, language, isBase, easyRead), [catalog, language, isBase, easyRead])
  const sourceIds = useMemo(() => new Set(sourceEntriesOf(catalog, easyRead).map((entry) => entry.id)), [catalog, easyRead])
  const sourceById = useMemo(() => new Map(rows.map((row) => [row.id, row.source])), [rows])
  const targetById = useMemo(() => new Map(rows.map((row) => [row.id, row.target])), [rows])
  const total = rows.length
  const scopeIds = useMemo(() => filterRows(rows, { ...NO_FILTER, category, pageId: pageScope }).map((row) => row.id), [rows, category, pageScope])

  const review = useTranslationReview({
    label,
    language,
    enabled: data.reviewEnabled && !isBase,
    scopeIds,
    pageId: pageScope,
    sourceById,
    targetById,
    locked,
  })
  const reviewOf = useCallback((id: string): ReviewItem | undefined => review.items.get(id) ?? review.applied.get(id), [review.items, review.applied])

  const missingByLanguage = useMemo(() => {
    const map = new Map<string, number>()
    for (const code of languages) {
      if (isBaseLanguage(code, baseLanguage)) continue
      map.set(code, sourceIds.size - countTranslated(sourceIds, catalog?.translations[code]?.entries))
    }
    return map
  }, [languages, baseLanguage, sourceIds, catalog])
  const missingTotal = useMemo(() => [...missingByLanguage.values()].reduce((sum, count) => sum + count, 0), [missingByLanguage])

  const base = useMemo(() => filterRows(rows, { ...NO_FILTER, category, pageId: pageScope, search }), [rows, category, pageScope, search])
  const lookMatches = useCallback(
    (row: TranslateRow, filter: LookFilter) => {
      if (filter === "all") return true
      if (filter === "untranslated") return !isBase && isUntranslated(row)
      const item = review.items.get(row.id)
      return matchesReviewFilter(item, filter === "needs-look" ? "needs-attention" : filter === "checked" ? "acceptable" : "accepted-anyway")
    },
    [isBase, review.items],
  )
  const counts = useMemo(() => {
    const out = { all: base.length, "needs-look": 0, untranslated: 0, checked: 0, kept: 0 }
    for (const row of base) {
      if (lookMatches(row, "needs-look")) out["needs-look"] += 1
      if (lookMatches(row, "untranslated")) out.untranslated += 1
      if (lookMatches(row, "checked")) out.checked += 1
      if (lookMatches(row, "kept")) out.kept += 1
    }
    return out
  }, [base, lookMatches])
  const matching = useMemo(() => base.filter((row) => lookMatches(row, look)), [base, look, lookMatches])
  const shown = useStableMembership(base, matching, `${language}|${look}|${category}|${pageScope}|${search}`, keyOf)

  const placeOf = usePlaceLabel(pages, sourceById)
  const pageNumberOf = useCallback((pageId: string) => pages.find((page) => page.pageId === pageId)?.pageNumber ?? Number(pageId.slice(2, 5)), [pages])
  const languageLabel = languageName(language, i18n.locale)
  const sourceLabel = languageName(baseLanguage, i18n.locale)

  const { markApplied, acceptAnyway } = review
  const applySuggestion = useCallback(
    (id: string, text: string, previous: string) => {
      const item = review.items.get(id)
      save.save(id, text, previous)
      if (item) markApplied(item)
    },
    [review.items, save, markApplied],
  )

  const scopeOptions = languages.map((code) => ({
    value: code,
    label: isBaseLanguage(code, baseLanguage) ? <Trans>{languageName(code, i18n.locale)} book</Trans> : languageName(code, i18n.locale),
    count: isBaseLanguage(code, baseLanguage) ? undefined : total - (missingByLanguage.get(code) ?? 0),
  }))
  const changeLanguage = (code: string) => {
    setActive(code)
    setLook("all")
    setPageScope(null)
  }
  const scope =
    languages.length <= 4 ? (
      <ScopeSwitch options={scopeOptions} value={language} onChange={changeLanguage} ariaLabel={t`Language`} />
    ) : (
      <OptionMenu options={scopeOptions} value={language} onChange={changeLanguage} ariaLabel={t`Language`} tinted />
    )
  const tabs: StepFilterOption<LookFilter>[] = [
    { value: "all", label: t`All`, count: counts.all },
    ...(review.hasResults ? [{ value: "needs-look" as const, label: t`Needs a look`, count: counts["needs-look"], tone: counts["needs-look"] > 0 ? ("attention" as const) : undefined }] : []),
    ...(!isBase ? [{ value: "untranslated" as const, label: t`Not translated`, count: counts.untranslated }] : []),
    ...(review.hasResults ? [{ value: "checked" as const, label: t`Checked`, count: counts.checked }, { value: "kept" as const, label: t`Kept as is`, count: counts.kept }] : []),
  ]
  const typeLabels: Record<(typeof CATEGORY_KEYS)[number], string> = {
    text: t`Text`,
    captions: friendly ? t`Image descriptions` : t`Captions`,
    answers: t`Answers`,
    glossary: t`Glossary`,
    "easy-read": t`Easy Read`,
  }
  const typeOptions = [
    { value: "all" as CatalogCategory, label: t`All types` },
    ...CATEGORY_KEYS.filter((key) => rows.some((row) => row.category === key)).map((key) => ({ value: key as CatalogCategory, label: typeLabels[key] })),
  ]

  const needsLook = counts["needs-look"]
  const translatedInto = languages.filter((code) => !isBaseLanguage(code, baseLanguage)).length
  const notes = useMemo<StepNote[]>(() => {
    if (!done || missingTotal === 0) return []
    return [
      {
        id: "untranslated",
        icon: Languages,
        attention: true,
        title: t`${plural(missingTotal, { one: "# text isn't translated", other: "# texts aren't translated" })}`,
        body: t`Translate missing fills them in. Translations you already have, and your edits, are kept.`,
        actions: [{ label: <Trans>Translate missing</Trans>, primary: true, onClick: confirm.request, disabled: !confirm.canRun, disabledReason: confirm.disabledReason }],
      },
    ]
  }, [done, missingTotal, confirm.request, confirm.canRun, confirm.disabledReason, t])

  const pagesWithText = useMemo(() => {
    const withRows = new Set(rows.map((row) => row.pageId).filter(Boolean))
    return pages.filter((page) => withRows.has(page.pageId))
  }, [pages, rows])

  const sideCard: ReactNode = (
    <div className="flex flex-col gap-4 rounded-2xl border bg-card p-5">
      <p className="text-[13px] font-semibold text-foreground">
        <Trans>Translations</Trans>
      </p>
      <ul className="flex flex-col gap-3">
        {languages
          .filter((code) => !isBaseLanguage(code, baseLanguage))
          .map((code) => {
            const done = total - (missingByLanguage.get(code) ?? 0)
            return (
              <li key={code} className="flex flex-col gap-1">
                <button type="button" onClick={() => changeLanguage(code)} className="flex items-center justify-between text-left text-[12.5px] text-foreground hover:underline">
                  <span className={cn(code === language && "font-semibold")}>{languageName(code, i18n.locale)}</span>
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{t`${done} of ${total}`}</span>
                </button>
                <span aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <span className="block h-full rounded-full bg-[color:var(--chrome-hex)]" style={{ width: `${total > 0 ? (done / total) * 100 : 0}%` }} />
                </span>
              </li>
            )
          })}
      </ul>
      {needsLook > 0 && (
        <button type="button" onClick={() => setLook("needs-look")} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-[12.5px] text-foreground hover:bg-muted">
          <span aria-hidden className="size-2 rounded-full bg-[#d97706] dark:bg-[#fbbf24]" />
          {t`${plural(needsLook, { one: "# text needs a look", other: "# texts need a look" })}`}
        </button>
      )}
    </div>
  )

  const def: StageResultsDef<TranslateRow> = {
    slug: plugin.slug,
    hex: plugin.hex,
    layout: "pairs",
    title: getStageLabelI18n("translate"),
    count: t`${plural(total, { one: "# text", other: "# texts" })}`,
    help: {
      title: t`How translations work`,
      body: t`AI translated every text of the book into each language you picked. Pick a language in the toolbar, then fix any translation; it saves on its own when you leave the field, and Undo puts the old one back.`,
    },
    search: {
      value: search,
      onChange: setSearch,
      placeholder: t`Search text or translation…`,
      matches: search.trim() ? { shown: shown.length, total } : undefined,
    },
    status: {
      streams: true,
      finished: {
        fact: t`${plural(translatedInto, { one: "Translated into # language", other: "Translated into # languages" })}`,
        hint: needsLook > 0 ? t`${languageLabel}: ${plural(needsLook, { one: "# text needs a look before you publish.", other: "# texts need a look before you publish." })}` : t`Read a few translations in each language before you publish.`,
        again: { label: <Trans>Translate again</Trans>, run: confirm.request, disabled: !confirm.canRun },
      },
      notes,
      outcome: { pages, retry: { run: confirm.request, canRun: confirm.canRun, reason: confirm.disabledReason }, onOpenPage: setPageScope },
    },
    toolbarLeft: (
      <>
        {scope}
        <StepFilterTabs options={tabs} value={look} onChange={setLook} ariaLabel={t`Show texts that are`} accent={plugin.hex} />
      </>
    ),
    toolbarRight: typeOptions.length > 2 ? <OptionMenu label={<Trans>Type</Trans>} options={typeOptions} value={category} onChange={setCategory} ariaLabel={t`Type of text`} /> : undefined,
    goToPage: {
      pages: pagesWithText,
      onJump: (page) => setPageScope(page.pageId),
      scope: pageScope ? { pageNumber: pageNumberOf(pageScope) } : null,
      onClearScope: () => setPageScope(null),
    },
    toolbarCount: t`${shown.length} of ${total}`,
    items: loading || !catalog ? null : shown,
    skeletonCount: 14,
    keyOf,
    pageOf: (row) => row.pageId,
    ariaLabel: t`Texts in ${languageLabel}`,
    rowEm: PAIR_EM,
    cardRowEm: 6.4,
    renderItem: (row, { selected }) => {
      const item = reviewOf(row.id)
      return (
        <PairRow
          where={row.pageId ? t`p. ${pageNumberOf(row.pageId)}` : placeOf(row.id)}
          left={isBase ? row.id : row.source}
          right={row.target || <span className="text-muted-foreground italic">{t`Not translated yet`}</span>}
          dot={item && needsAttention(item) ? "attention" : !isBase && isUntranslated(row) ? "missing" : save.rows.has(row.id) ? "edited" : null}
          selected={selected}
        />
      )
    },
    renderSkeleton: () => <PairRow skeleton />,
    renderCard: (row) => <OpenRow row={row} place={placeOf(row.id)} where={row.pageId ? t`p. ${pageNumberOf(row.pageId)}` : placeOf(row.id)} language={language} locked={locked} save={save} review={reviewOf(row.id)} />,
    renderCardSkeleton: () => <PairRow skeleton />,
    renderPane: (row) => {
      const others = languages
        .filter((code) => code !== language && !isBaseLanguage(code, baseLanguage))
        .map((code) => ({ code, name: languageName(code, i18n.locale), text: catalog?.translations[code]?.entries.find((entry) => entry.id === row.id)?.text ?? "" }))
      const index = rows.findIndex((candidate) => candidate.id === row.id)
      const neighbours = [rows[index - 1], rows[index + 1]].filter((candidate): candidate is TranslateRow => !!candidate && candidate.pageId === row.pageId && !!row.pageId)
      return (
        <TextPane
          row={row}
          place={placeOf(row.id)}
          language={language}
          languageLabel={languageLabel}
          sourceLabel={t`${sourceLabel} · book language`}
          isBase={isBase}
          locked={locked}
          save={save}
          review={reviewOf(row.id)}
          applied={review.applied.has(row.id)}
          accepting={review.accepting === row.id}
          hex={plugin.hex}
          others={others}
          neighbours={neighbours}
          onApplySuggestion={applySuggestion}
          onAcceptAnyway={acceptAnyway}
          onPageScope={pageScope ? null : setPageScope}
        />
      )
    },
    noMatches: (
      <NoMatches
        query={search}
        noun={t`texts`}
        total={total}
        filtered={look !== "all" || category !== "all" || !!pageScope}
        reason={look === "untranslated" ? t`Every text here is translated.` : look === "needs-look" ? t`No text needs a look.` : undefined}
        onClear={() => {
          setSearch("")
          setLook("all")
          setCategory("all")
          setPageScope(null)
        }}
      />
    ),
    sideCard,
    save: saveSource,
    extra: confirm.dialogs,
  }
  return <ResultsScreen stepProps={stepProps} def={def} />
}

