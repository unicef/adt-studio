import { useCallback, useDeferredValue, useMemo, useState, type ReactNode } from "react"
import { Languages, RefreshCw } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { useStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { useRerunConfirm } from "@/components/app/screens/pipeline/runs/useRerunConfirm"
import { useStageRerun } from "@/components/app/screens/pipeline/runs/useStageRerun"
import type { StepProps } from "../../shared/types"
import { NoMatches } from "../../shared/list/NoMatches"
import { PageByPageScreen } from "../../shared/pagebypage/PageByPageScreen"
import { type PageListEntry } from "../../shared/pagebypage/PageList"
import { missingStatus } from "../../shared/pagebypage/pageStatusPriority"
import { PageThumb, PlainPage } from "../../shared/pagebypage/PageThumb"
import { ResultsStatusRow } from "../../shared/results/ResultsStatusRow"
import { HeaderButton } from "../../shared/pagebypage/headerFold"
import { usePageByPageHelp } from "../../shared/pagebypage/help"
import { PAGE_PICKER } from "../../shared/pagebypage/PageGroup"
import { StepVersionPicker } from "../../shared/StepVersionPicker"
import { translationVersionDiff } from "../../shared/versionDiffs"
import { useReportSave } from "../../shared/results/SaveTick"
import { languageName } from "../languageName"
import { useTranslationSaveSource } from "../useTranslationSaveSource"
import { OptionMenu } from "../../shared/pagebypage/OptionMenu"
import { buildRows, isBaseLanguage, isUntranslated, type TranslateRow } from "../translateState"
import type { useTranslateData } from "../useTranslateData"
import { useTranslationSave } from "../useTranslationSave"
import { ReviewBand, type ReviewCopy } from "../../shared/review/ReviewBand"
import { useReviewFilter } from "../../shared/review/useReviewFilter"
import { useStageReview } from "../../shared/review/useStageReview"
import { LanguagesPageGroup, type LanguagesGroup } from "./LanguagesPageGroup"
import { LanguagesGroupsSkeleton } from "./LanguagesSkeleton"

type LanguagesFilter = "all" | "untranslated" | "edited"

const OTHER = "other"
/** Translated pictures are the stage's too, but they have no card here. */
const CARD_KINDS = ["translation"] as const

/**
 * Languages, page by page (results figma 10792:4036, round 9): the language being checked in a picker after
 * the count (the book's language inside its menu), and every page's texts as full-width rows with the
 * translation always editable.
 */
export function LanguagesPageByPage({ stepProps, data, done, loading }: { stepProps: StepProps; data: ReturnType<typeof useTranslateData>; done: boolean; loading: boolean }) {
  const { label, plugin, pages } = stepProps
  const { t, i18n } = useLingui()
  const pageByPageHelp = usePageByPageHelp("translate")
  const { languages, baseLanguage, easyRead, catalog } = data
  const targets = useMemo(() => languages.filter((code) => !isBaseLanguage(code, baseLanguage)), [languages, baseLanguage])
  const [picked, setPicked] = useState<string | null>(null)
  const language = picked && targets.includes(picked) ? picked : (targets[0] ?? "")
  const [filter, setFilter] = useState<LanguagesFilter>("all")
  const [search, setSearch] = useState("")
  const query = useDeferredValue(search).trim().toLocaleLowerCase()

  const save = useTranslationSave(label, language, false)
  useReportSave(useTranslationSaveSource(save))
  const rerun = useStageRerun(label, "translate")
  const confirm = useRerunConfirm("translate", rerun)
  const locked = useStageActivity("translate").isActive

  const rows = useMemo(() => (language ? buildRows(catalog, language, false, easyRead) : []), [catalog, language, easyRead])
  const editedIds = useMemo(
    () => new Set((catalog?.translations[language]?.entries ?? []).filter((entry) => entry.source === "manual").map((entry) => entry.id)),
    [catalog, language],
  )
  const total = rows.length

  // Pages in book order, then the texts that sit on no page (quizzes, glossary).
  const groups = useMemo(() => {
    const byPage = new Map<string, TranslateRow[]>()
    for (const row of rows) {
      const key = row.pageId && pages.some((page) => page.pageId === row.pageId) ? row.pageId : OTHER
      const list = byPage.get(key) ?? []
      list.push(row)
      byPage.set(key, list)
    }
    const list: Array<LanguagesGroup & { pageNumber: number | null; hasPicture: boolean }> = []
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

  const review = useStageReview(label, "translate", { language, kinds: CARD_KINDS })
  const { attention } = review.marks
  const listed = useMemo(() => new Set(rows.map((row) => row.id)), [rows])
  const reviewFilter = useReviewFilter(review, listed)
  const onlyIds = reviewFilter.ids

  const matches = useCallback(
    (row: TranslateRow) =>
      (!onlyIds || onlyIds.has(row.id)) &&
      (filter === "all" || (filter === "untranslated" ? isUntranslated(row) : editedIds.has(row.id))) &&
      (!query || row.source.toLocaleLowerCase().includes(query) || row.target.toLocaleLowerCase().includes(query)),
    [filter, query, editedIds, onlyIds],
  )
  const shown = useMemo(() => groups.map((group) => ({ ...group, rows: group.rows.filter(matches) })).filter((group) => group.rows.length > 0), [groups, matches])
  const shownTexts = useMemo(() => shown.reduce((sum, group) => sum + group.rows.length, 0), [shown])

  const entries = useMemo<PageListEntry[] | null>(
    () =>
      loading || !catalog
        ? null
        : shown.map((group) => {
            const toReview = group.rows.filter((row) => attention.has(row.id)).length
            const untranslated = group.rows.some(isUntranslated) ? (locked ? t`Waiting for translations` : t`Some texts aren't translated yet`) : null
            const needsReview = t`${plural(toReview, { one: "# translation may need attention", other: "# translations may need attention" })}`
            return {
              key: group.key,
              title: group.pageNumber === null ? <Trans>Not on a page</Trans> : <Trans>Page {group.pageNumber}</Trans>,
              sub: t`${plural(group.rows.length, { one: "# text", other: "# texts" })}`,
              thumb: group.pageNumber === null ? <PlainPage /> : <PageThumb label={label} pageId={group.key} hasPicture={group.hasPicture} />,
              goLabel: group.pageNumber === null ? t`Go to the texts not on a page` : t`Go to page ${group.pageNumber}`,
              short: group.pageNumber === null ? "—" : String(group.pageNumber),
              // One mark per page: "may need attention" wins, and the tooltip gives both reasons.
              ...(toReview > 0
                ? { status: "review" as const, statusLabel: untranslated ? `${needsReview} · ${untranslated}` : needsReview }
                : untranslated
                  ? { status: missingStatus(locked), statusLabel: untranslated }
                  : {}),
              edited: group.rows.some((row) => editedIds.has(row.id)),
            }
          }),
    [loading, catalog, shown, label, editedIds, attention, locked, t],
  )

  const onSave = useCallback((row: TranslateRow, text: string) => save.save(row.id, text, row.target), [save])
  const translateMissing = useMemo(() => ({ run: confirm.request, disabled: !confirm.canRun, reason: confirm.disabledReason ?? undefined }), [confirm.request, confirm.canRun, confirm.disabledReason])
  const lockedReason = t`Wait for ${getStageLabelI18n("translate")} to finish.`
  const editedCount = editedIds.size
  const untranslatedCount = rows.filter(isUntranslated).length

  const languageOptions = targets.map((code) => ({ value: code, label: languageName(code, i18n.locale), short: code.toUpperCase() }))
  const picker =
    targets.length > 0 ? (
      <OptionMenu
        look="picker"
        heading={<Trans>From {languageName(baseLanguage, i18n.locale)}</Trans>}
        options={languageOptions}
        value={language}
        onChange={(code) => {
          setPicked(code)
          setFilter("all")
        }}
        ariaLabel={t`Language to check`}
      />
    ) : null
  const ready = !loading && !!catalog
  const versionDiff = useMemo(() => translationVersionDiff(t, new Map((catalog?.entries ?? []).map((entry) => [entry.id, entry.text]))), [catalog, t])
  const version = catalog?.translations[language]?.version ?? null

  const reviewCopy: ReviewCopy = {
    count: (count) => t`${plural(count, { one: "# translation", other: "# translations" })} · ${languageName(language, i18n.locale)}`,
    updating: (count) => t`${plural(count, { one: "Translating # text…", other: "Translating # texts…" })}`,
    updated: (count) => t`${plural(count, { one: "# text was translated.", other: "# texts were translated." })}`,
    kept: (count) => t`${plural(count, { one: "# translation is marked current. Nothing was regenerated.", other: "# translations are marked current. Nothing was regenerated." })}`,
    editsKept: () => (review.plan.replace.length > 0 ? t`Your edits were kept: keep them, or replace them with new translations.` : null),
  }
  // While the step runs, texts with no translation yet are on their way, not a problem.
  const showBand = ready && !!language && (!locked || review.updating || attention.size > 0)

  let body: ReactNode
  if (loading || !catalog) body = <LanguagesGroupsSkeleton />
  else if (shown.length === 0)
    body = (
      <NoMatches
        query={search}
        noun={t`texts`}
        total={total}
        filtered={filter !== "all" || reviewFilter.only}
        reason={filter === "untranslated" ? t`Every text is translated.` : filter === "edited" ? t`You haven't changed any translation yet.` : undefined}
        onClear={() => {
          setSearch("")
          setFilter("all")
          reviewFilter.clear()
        }}
      />
    )
  else
    body = shown.map((group) => (
      <LanguagesPageGroup
        key={`${language}:${group.key}`}
        label={label}
        group={group}
        review={review.marks}
        language={language}
        editedIds={editedIds}
        save={save}
        locked={locked}
        lockedReason={lockedReason}
        onSave={onSave}
        translateMissing={translateMissing}
      />
    ))

  return (
    <PageByPageScreen
      stepProps={stepProps}
      def={{
        title: getStageLabelI18n("translate"),
        count: ready ? t`${plural(rows.length, { one: "# text", other: "# texts" })}` : undefined,
        help: pageByPageHelp,
        search: {
          value: search,
          onChange: setSearch,
          placeholder: t`Search original or translation`,
          matches: query ? { shown: shownTexts, total } : undefined,
        },
        picker,
        chips: {
          options: [
            { value: "untranslated" as const, label: t`Not translated`, count: ready ? untranslatedCount : undefined },
            { value: "edited" as const, label: t`Edited by you`, count: ready ? editedCount : undefined },
          ],
          value: filter === "all" ? null : filter,
          onChange: (next) => setFilter(next ?? "all"),
          ariaLabel: t`Show texts`,
        },
        actions: done && untranslatedCount > 0 && (
              <HeaderButton
                main
                icon={Languages}
                badge={untranslatedCount}
                tip={t`Translate ${untranslatedCount} missing`}
                onClick={confirm.request}
                disabled={!confirm.canRun}
                title={confirm.disabledReason ?? t`Translates only the texts that aren't translated yet. Your translations and edits are kept.`}
              >
                <Trans>Translate {untranslatedCount} missing</Trans>
              </HeaderButton>
        ),
        rerun: (
          <HeaderButton main={!(done && untranslatedCount > 0)} icon={RefreshCw} tip={t`Translate again`} onClick={confirm.request} disabled={!confirm.canRun}>
            <Trans>Translate again</Trans>
          </HeaderButton>
        ),
        after:
          (ready || loading) && language ? (
            <StepVersionPicker
              label={label}
              step="text-catalog-translation"
              itemId={language}
              currentVersion={version}
              isSaving={[...save.rows.values()].some((row) => row.state === "saving")}
              diff={versionDiff}
              triggerClassName={PAGE_PICKER}
              pending={!ready}
            />
          ) : null,
        notice: (
          <ResultsStatusRow
            look="notice" loading={loading}
            label={label}
            slug={plugin.slug}
            hex={plugin.hex}
            streams
            outcome={{ pages, retry: { run: confirm.request, canRun: confirm.canRun, reason: confirm.disabledReason } }}
          />
        ),
        banner: showBand ? <ReviewBand review={review} copy={reviewCopy} only={reviewFilter.only} onOnly={reviewFilter.setOnly} /> : null,
        entries,
        listCount: shown.length,
        listLegendLabels: { partial: t`Not all translated` },
        listLabel: t`Pages with text`,
        children: body,
        extra: confirm.dialogs,
      }}
    />
  )
}
