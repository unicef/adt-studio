import { useCallback, useDeferredValue, useMemo, useState } from "react"
import { Languages } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { needsAttention } from "@/components/pipeline/components/output-review/review-plan"
import { useStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { useRerunConfirm } from "@/components/app/screens/pipeline/runs/useRerunConfirm"
import { useStageRerun } from "@/components/app/screens/pipeline/runs/useStageRerun"
import type { OutputStatus } from "@adt/types"
import { useOutputs } from "@/hooks/use-outputs"
import type { StepProps } from "../../shared/types"
import { NoMatches } from "../../shared/list/NoMatches"
import { BookPageScreen, type BookPageGroup, type PageItem } from "../../shared/bookpage/BookPageScreen"
import { reasonOf, useReasonWords, type ItemStateCopy, type ReasonKind } from "../../shared/bookpage/ItemState"
import type { NeedYouCopy } from "../../shared/bookpage/NeedYou"
import type { CatalogCategory } from "@/components/pipeline/stages/languages/lib/catalog-entries"
import { ChoicePicker, type Choice } from "../../shared/bookpage/ChoicePicker"
import { TextTypePicker } from "../../shared/bookpage/TextTypePicker"
import { byLocale } from "../../speech/useSpeechModel"
import { useSpeechTextSave } from "../../speech/pagebypage/useSpeechTextSave"
import type { PageMark } from "../../shared/bookpage/marks"
import { marksOf } from "../../shared/bookpage/pageMarks"
import { ResultsStatusRow } from "../../shared/results/ResultsStatusRow"
import { HeaderButton } from "../../shared/pagebypage/headerFold"
import { rowTag } from "./placeTag"
import { usePageByPageHelp } from "../../shared/pagebypage/help"
import { PAGE_PICKER } from "../../shared/pagebypage/PageGroup"
import { StepVersionPicker } from "../../shared/StepVersionPicker"
import { translationVersionDiff } from "../../shared/versionDiffs"
import { useReportSave } from "../../shared/results/SaveTick"
import { localeKey, outputKey, useStageReview } from "../../shared/review/useStageReview"
import { languageName } from "../languageName"
import { useTranslationSaveSource } from "../useTranslationSaveSource"
import { buildRows, isBaseLanguage, isUntranslated, sourceEntriesOf, type TranslateRow } from "../translateState"
import type { useTranslateData } from "../useTranslateData"
import { useTranslationSave } from "../useTranslationSave"
import { PictureRow } from "./PictureRow"
import { TranslationRow } from "./TranslationRow"
import { usePageWords } from "../../shared/list/pageWords"
import { AgainButton } from "../../shared/pagebypage/AgainButton"

type LanguagesFilter = "all" | "untranslated" | "edited"

const OTHER = "other"

interface Picture {
  id: string
  pageId: string
  translatedId: string | undefined
}

/** The id of a text's place on the built page: its Easy Read version sits where the text does. */
const placeIdOf = (id: string) => id.replace(/_easy_read$/, "")
const textKey = (id: string) => `text:${id}`
const pictureKey = (id: string) => `picture:${id}`

/**
 * Languages around the book page (results look A, 23 Dec): the language being checked in a picker that says what each
 * one still needs, the pages with what they need in words, the built page, and the page's texts with their translation
 * edited in place. Translated pictures are items of their page too.
 */
export function LanguagesPageByPage({ stepProps, data, done, loading }: { stepProps: StepProps; data: ReturnType<typeof useTranslateData>; done: boolean; loading: boolean }) {
  const { label, plugin, pages } = stepProps
  const { t, i18n } = useLingui()
  const pageWords = usePageWords()
  const pageByPageHelp = usePageByPageHelp("translate")
  const { languages, baseLanguage, easyRead, catalog, translatedImages } = data
  const targets = useMemo(() => languages.filter((code) => !isBaseLanguage(code, baseLanguage)), [languages, baseLanguage])
  const [picked, setPicked] = useState<string | null>(null)
  const language = picked && targets.includes(picked) ? picked : (targets[0] ?? "")
  const [filter, setFilter] = useState<LanguagesFilter>("all")
  const [type, setType] = useState<CatalogCategory>("all")
  const [search, setSearch] = useState("")
  const query = useDeferredValue(search).trim().toLocaleLowerCase()

  const save = useTranslationSave(label, language, false)
  useReportSave(useTranslationSaveSource(save))
  // What the voice says for a translation can be put right here too, before any audio is made (as develop).
  const spoken = useSpeechTextSave(label, language)
  useReportSave(spoken.source)
  const rerun = useStageRerun(label, "translate")
  const confirm = useRerunConfirm("translate", rerun)
  const locked = useStageActivity("translate").isActive
  const { data: outputs } = useOutputs(label)

  const baseName = languageName(baseLanguage, i18n.locale)
  // The reason names the language, without its region ("Portuguese changed").
  const targetName = languageName(language, i18n.locale)
  const textReason = useReasonWords({ missing: t`Not translated` })
  const pictureReason = useReasonWords({ missing: t`Not translated` })

  const rows = useMemo(() => (language ? buildRows(catalog, language, false, easyRead) : []), [catalog, language, easyRead])
  // A picture without a description yet has nothing to translate: it isn't a row here, and Update leaves it to its own step.
  const rowIds = useMemo(() => new Set(rows.map((row) => row.id)), [rows])
  const hasRow = useCallback(({ identity }: OutputStatus) => identity.kind !== "translation" || rowIds.has(identity.id), [rowIds])
  const review = useStageReview(label, "translate", { language, shows: hasRow })
  // With a type picked, the list under the page and its buttons are about that type only.
  const typeIds = useMemo(() => new Set(rows.filter((row) => row.category === type).map((row) => row.id)), [rows, type])
  const ofType = useCallback(({ identity }: OutputStatus) => (type === "all" ? identity.kind !== "translation" || rowIds.has(identity.id) : identity.kind === "translation" && typeIds.has(identity.id)), [type, rowIds, typeIds])
  const typeReview = useStageReview(label, "translate", { language, shows: ofType })
  const editedIds = useMemo(
    () => new Set((catalog?.translations[language]?.entries ?? []).filter((entry) => entry.source === "manual").map((entry) => entry.id)),
    [catalog, language],
  )
  const total = rows.length
  const typeRows = useMemo(() => (type === "all" ? rows : rows.filter((row) => row.category === type)), [rows, type])
  const speechById = useMemo(() => new Map((byLocale(catalog?.speechTexts, language)?.entries ?? []).map((entry) => [entry.id, entry])), [catalog, language])

  // The pictures this language has, or should have, a translated version of.
  const pictures = useMemo(() => {
    const map = new Map<string, Picture>()
    if (!language) return map
    for (const output of review.byKey.values()) {
      const { kind, id } = output.identity
      if (kind === "image-translation" && !output.excluded) map.set(id, { id, pageId: output.pageIds[0] ?? /^pg\d+/.exec(id)?.[0] ?? OTHER, translatedId: translatedImages.get(`${id}::${language}`) })
    }
    return map
  }, [review.byKey, translatedImages, language])

  // Pages in book order, then the texts that sit on no page (quizzes, glossary). A picture comes before its description.
  const byPage = useMemo(() => {
    const known = new Set(pages.map((page) => page.pageId))
    const texts = new Map<string, TranslateRow[]>()
    for (const row of rows) {
      const key = row.pageId && known.has(row.pageId) ? row.pageId : OTHER
      texts.set(key, [...(texts.get(key) ?? []), row])
    }
    return [...pages.map((page) => ({ key: page.pageId, page })), { key: OTHER, page: null }].flatMap(({ key, page }) => {
      const pageRows = texts.get(key) ?? []
      const own = [...pictures.values()].filter((picture) => (known.has(picture.pageId) ? picture.pageId : OTHER) === key)
      return pageRows.length + own.length > 0 ? [{ key, page, rows: pageRows, pictures: own }] : []
    })
  }, [pages, rows, pictures])

  const reasonOfText = useCallback((row: TranslateRow) => reasonOf(review.byKey.get(outputKey("translation", row.id)), isUntranslated(row)), [review.byKey])
  const reasonOfPicture = useCallback((picture: Picture) => reasonOf(review.byKey.get(outputKey("image-translation", picture.id)), !picture.translatedId), [review.byKey])

  const matches = useCallback(
    (row: TranslateRow) =>
      (type === "all" || row.category === type) &&
      (filter === "all" || (filter === "untranslated" ? isUntranslated(row) : editedIds.has(row.id))) &&
      (!query || row.source.toLocaleLowerCase().includes(query) || row.target.toLocaleLowerCase().includes(query)),
    [type, filter, query, editedIds],
  )

  const translating = t`Translating…`
  const toCheckWords = (count: number) => t`${plural(count, { one: "# to check", other: "# to check" })}`
  const untranslatedWords = (count: number) => t`${plural(count, { one: "# not translated", other: "# not translated" })}`
  const { isWriting, byKey } = review
  const tagged = (row: TranslateRow) => {
    const tag = rowTag(row.id)
    return tag ? `${i18n._(tag)}. ${row.source}` : row.source
  }
  const groupsOf = (keepText: (row: TranslateRow) => boolean, keepPicture: (picture: Picture) => boolean): BookPageGroup[] =>
    byPage.flatMap(({ key, page, rows: pageRows, pictures: pagePictures }) => {
      const itemOf = (itemKey: string, placeId: string, text: string, reason: ReasonKind | null, words: (reason: ReasonKind) => string, output: Parameters<typeof isWriting>[0] | undefined): PageItem => ({
        key: itemKey,
        placeId,
        need: !reason || !output
          ? null
          : { text, mark: (output && isWriting(output)) || (locked && reason === "missing") ? { kind: "busy", words: translating } : { kind: reason === "missing" ? "missing" : "check", words: words(reason) } },
      })
      const number = page?.pageNumber ?? null
      const shownPictures = pagePictures.filter(keepPicture)
      const items: PageItem[] = []
      const pictureItem = (picture: Picture) =>
        itemOf(pictureKey(picture.id), picture.id, number === null ? t`Picture` : t`Picture on page ${number}`, reasonOfPicture(picture), pictureReason, byKey.get(outputKey("image-translation", picture.id)))
      const placed = new Set<string>()
      const shownRows = pageRows.filter(keepText)
      for (const row of shownRows) {
        const picture = shownPictures.find((candidate) => candidate.id === row.id)
        if (picture) {
          placed.add(picture.id)
          items.push(pictureItem(picture))
        }
        items.push(itemOf(textKey(row.id), placeIdOf(row.id), tagged(row), reasonOfText(row), textReason, byKey.get(outputKey("translation", row.id))))
      }
      items.unshift(...shownPictures.filter((picture) => !placed.has(picture.id)).map(pictureItem))
      if (items.length === 0) return []
      const marks = marksOf(items, { check: toCheckWords, missing: untranslatedWords, busy: () => translating })
      const texts = t`${plural(shownRows.length, { one: "# text", other: "# texts" })}`
      const pictureCount = shownPictures.length
      return [
        {
          key,
          page,
          title: !page ? t`Not on a page` : pageWords.page(page),
          short: number === null ? "—" : String(number),
          sub: pictureCount > 0 ? t`${texts}, ${plural(pictureCount, { one: "# picture", other: "# pictures" })}` : texts,
          marks,
          items,
        },
      ]
    })

  const ready = !loading && !!catalog
  // `groupsOf` reads what these list.
  const deps = [byPage, byKey, review.updating, review.writing, reasonOfText, reasonOfPicture, locked, i18n.locale]
  const groups = useMemo(() => (ready ? groupsOf(matches, () => !query && filter === "all" && type === "all") : null), [ready, matches, query, filter, type, ...deps])
  const needs = useMemo(() => (ready ? groupsOf((row) => type === "all" || row.category === type, () => type === "all") : []), [ready, type, ...deps])
  const shownTexts = groups?.reduce((sum, group) => sum + group.items.filter((item) => item.key.startsWith("text:")).length, 0) ?? 0
  const shownPages = groups?.filter((group) => group.page).length ?? 0

  const rowById = useMemo(() => {
    const map = new Map<string, { row: TranslateRow; index: number; count: number }>()
    for (const group of byPage) group.rows.forEach((row, index) => map.set(row.id, { row, index: index + 1, count: group.rows.length }))
    return map
  }, [byPage])

  // What each language still needs, for the picker.
  const choices = useMemo<Choice<string>[]>(() => {
    const sourceIds = new Set(sourceEntriesOf(catalog, easyRead).map((entry) => entry.id))
    const needs = new Map<string, { check: number; missing: number }>()
    for (const output of outputs?.outputs ?? []) {
      const { kind, id, language: code } = output.identity
      if (!code || output.excluded || !needsAttention(output) || (kind === "translation" ? !sourceIds.has(id) : kind !== "image-translation")) continue
      const own = needs.get(localeKey(code)) ?? { check: 0, missing: 0 }
      own[reasonOf(output, false) === "missing" ? "missing" : "check"] += 1
      needs.set(localeKey(code), own)
    }
    return targets.map((code) => {
      const { check, missing } = needs.get(localeKey(code)) ?? { check: 0, missing: 0 }
      const marks: PageMark[] = []
      if (check > 0) marks.push({ kind: "check", words: t`${plural(check, { one: "# to check", other: "# to check" })}` })
      if (missing > 0) marks.push({ kind: "missing", words: t`${plural(missing, { one: "# not translated", other: "# not translated" })}` })
      return { value: code, name: languageName(code, i18n.locale), short: code.toUpperCase(), marks, settled: outputs ? t`All translated` : undefined }
    })
  }, [catalog, easyRead, outputs, targets, i18n.locale, t])

  const onSave = useCallback((row: TranslateRow, text: string) => save.save(row.id, text, row.target), [save])
  const translateMissing = useMemo(() => ({ run: confirm.request, disabled: !confirm.canRun, reason: confirm.disabledReason ?? undefined }), [confirm.request, confirm.canRun, confirm.disabledReason])
  const lockedReason = t`Wait for ${getStageLabelI18n("translate")} to finish.`
  // The chips count what the text type leaves.
  const editedCount = type === "all" ? editedIds.size : typeRows.filter((row) => editedIds.has(row.id)).length
  const untranslatedCount = typeRows.filter(isUntranslated).length
  // A text the person cleared stays theirs: a run leaves it alone.
  const missingCount = rows.filter((row) => reasonOfText(row) === "missing").length
  const missingOfType = typeRows.filter((row) => reasonOfText(row) === "missing").length

  const versionDiff = useMemo(() => translationVersionDiff(t, new Map((catalog?.entries ?? []).map((entry) => [entry.id, entry.text]))), [catalog, t])
  const version = catalog?.translations[language]?.version ?? null

  const again = t`Translate again`
  const stateWords = (reason: string): ItemStateCopy => ({ reason, make: t`Translate`, again, replaceBody: t`A new translation replaces what you wrote.` })
  const needItems = needs.flatMap((group) => group.items.filter((item) => item.need))
  const needPictures = needItems.filter((item) => item.key.startsWith("picture:")).length
  const needTexts = needItems.length - needPictures
  const copy: NeedYouCopy = {
    title:
      needPictures === 0
        ? t`${plural(needTexts, { one: "# text needs you", other: "# texts need you" })}`
        : needTexts === 0
          ? t`${plural(needPictures, { one: "# picture needs you", other: "# pictures need you" })}`
          : t`${plural(needTexts, { one: "# text", other: "# texts" })} and ${plural(needPictures, { one: "# picture", other: "# pictures" })} need you`,
    updating: (count) => t`${plural(count, { one: "Translating # text…", other: "Translating # texts…" })}`,
    updated: (count) => t`${plural(count, { one: "# text was translated.", other: "# texts were translated." })}`,
    settled: type === "all" ? undefined : t`Nothing left to check in this type of text`,
    nameOf: ({ identity, pageIds }) => {
      const number = pages.find((candidate) => candidate.pageId === pageIds[0])?.pageNumber
      if (number === undefined) return undefined
      // A translation made from an older picture description takes that description with it.
      if (identity.kind === "caption") return t`Picture description on page ${number}`
      return identity.kind === "image-translation" ? t`Picture on page ${number}` : undefined
    },
    replaceTitle: (count) => t`${plural(count, { one: "Replace your edit with a new translation?", other: "Replace your # edits with new translations?" })}`,
    again,
  }

  const showAll = useCallback(() => {
    setSearch("")
    setFilter("all")
    setType("all")
  }, [])

  const renderItem = (key: string, selected: boolean, select: (key: string) => void) => {
    if (key.startsWith("picture:")) {
      const picture = pictures.get(key.slice("picture:".length))
      if (!picture) return null
      const reason = reasonOfPicture(picture)
      return (
        <PictureRow
          key={`${language}:${key}`}
          label={label}
          rowKey={key}
          imageId={picture.id}
          translatedId={picture.translatedId}
          names={{ from: baseName, to: targetName }}
          selected={selected}
          onSelect={select}
          output={byKey.get(outputKey("image-translation", picture.id))}
          review={review}
          words={stateWords(reason ? pictureReason(reason) : "")}
          locked={locked}
          translateMissing={translateMissing}
        />
      )
    }
    const found = rowById.get(key.slice("text:".length))
    if (!found) return null
    const { row, index, count } = found
    const reason = reasonOfText(row)
    return (
      <TranslationRow
        key={`${language}:${key}`}
        label={label}
        rowKey={key}
        row={row}
        index={index}
        count={count}
        language={language}
        edited={editedIds.has(row.id)}
        selected={selected}
        onSelect={select}
        output={byKey.get(outputKey("translation", row.id))}
        review={review}
        words={stateWords(reason ? textReason(reason) : "")}
        save={save.rows.get(row.id)}
        onSave={onSave}
        onUndo={save.undo}
        onRetry={save.retry}
        onResolve={save.resolve}
        speech={speechById.get(row.id)}
        spoken={spoken.rows.get(row.id)?.state}
        onSpoken={spoken.save}
        onSpokenUndo={spoken.undo}
        onSpokenRetry={spoken.source.retry}
        locked={locked}
        lockedReason={lockedReason}
        translateMissing={translateMissing}
      />
    )
  }

  return (
    <BookPageScreen
      stepProps={stepProps}
      def={{
        stage: "translate",
        scope: language,
        header: {
          title: getStageLabelI18n("translate"),
          help: pageByPageHelp,
          search: {
            value: search,
            onChange: setSearch,
            placeholder: t`Search original or translation`,
            matches: query ? { shown: shownTexts, total } : undefined,
          },
          picker:
            targets.length > 0 ? (
              <>
                <ChoicePicker
                  choices={choices}
                  value={language}
                  heading={<Trans>From {baseName}</Trans>}
                  ariaLabel={t`Language to check`}
                  onChange={(code) => {
                    setPicked(code)
                    setFilter("all")
                    setType("all")
                  }}
                />
                {ready && <TextTypePicker rows={rows} value={type} onChange={setType} />}
              </>
            ) : null,
          chips: {
            options: [
              { value: "untranslated" as const, label: t`Not translated`, count: ready ? untranslatedCount : undefined },
              { value: "edited" as const, label: t`Edited by you`, count: ready ? editedCount : undefined },
            ],
            value: filter === "all" ? null : filter,
            onChange: (next) => setFilter(next ?? "all"),
            ariaLabel: t`Show texts`,
          },
          actions: done && missingCount > 0 && (
            <HeaderButton
              main
              icon={Languages}
              badge={missingCount}
              tip={t`Translate ${missingCount} missing`}
              onClick={confirm.request}
              disabled={!confirm.canRun}
              title={confirm.disabledReason ?? t`Translates only the texts that aren't translated yet. Your translations and edits are kept.`}
            >
              <Trans>Translate {missingCount} missing</Trans>
            </HeaderButton>
          ),
          rerun: (
            <AgainButton stage="translate" review={review} main={!(done && missingCount > 0)} tip={again} run={confirm.request} disabled={!confirm.canRun}>
              <Trans>Translate again</Trans>
            </AgainButton>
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
        },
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
        groups,
        needs,
        summary: ready ? t`${plural(shownPages, { one: "# page", other: "# pages" })} · ${plural(shownTexts, { one: "# text", other: "# texts" })}` : null,
        listLabel: t`Pages with text`,
        onShowAll: showAll,
        review,
        listReview: typeReview,
        copy,
        incomplete: missingOfType > 0,
        renderItem,
        empty: (
          <NoMatches
            query={search}
            noun={t`texts`}
            total={total}
            filtered={filter !== "all" || type !== "all"}
            reason={type !== "all" ? undefined : filter === "untranslated" ? t`Every text is translated.` : filter === "edited" ? t`You haven't changed any translation yet.` : undefined}
            onClear={showAll}
          />
        ),
        noPage: <Trans>These texts come from the quizzes and the glossary, so there is no book page to show.</Trans>,
        extra: confirm.dialogs,
      }}
    />
  )
}
