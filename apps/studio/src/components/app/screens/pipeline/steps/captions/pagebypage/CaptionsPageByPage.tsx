import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { OutputStatus } from "@adt/types"
import type { PageDetail } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { useOptionalStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { needsAttention } from "@/components/pipeline/components/output-review/review-plan"
import { useOutputs } from "@/hooks/use-outputs"
import { pageQueryOptions } from "@/hooks/use-pages"
import type { StepProps } from "../../shared/types"
import type { StageSurface } from "../../shared/useStageSurface"
import { NoMatches } from "../../shared/list/NoMatches"
import { BookPageScreen, type BookPageGroup, type MiddleAt, type PageItem } from "../../shared/bookpage/BookPageScreen"
import { reasonOf, useReasonWords, type ItemStateCopy, type ReasonKind } from "../../shared/bookpage/ItemState"
import type { NeedYouCopy } from "../../shared/bookpage/NeedYou"
import { marksOf } from "../../shared/bookpage/pageMarks"
import type { FilterChip } from "../../shared/pagebypage/FilterChips"
import { usePageByPageHelp } from "../../shared/pagebypage/help"
import { useTextCatalog } from "../../shared/queries"
import { ResultsStatusRow } from "../../shared/results/ResultsStatusRow"
import { useBatchedPageSearch } from "../../shared/results/useBatchedPageSearch"
import { useStageReview } from "../../shared/review/useStageReview"
import { captionCountFor, pageMatchesCaptionFilter, useCaptionStats, type CaptionFilter } from "../useCaptionStats"
import { bookPictures, homeOf, picturesShown, undescribedOn, type Picture, type PicturePage } from "./bookPictures"
import { CaptionPageRows } from "./CaptionPageRows"
import { visibleCaptions } from "./captionMatch"
import { LargerPicture } from "./LargerPicture"
import { imageIdOf, pictureKey } from "./pictureKey"
import { usePageDetails } from "./usePageDetails"
import { pageNumbersOf, pageQueryMatcher } from "../../shared/list/pageJump"
import { usePageWords } from "../../shared/list/pageWords"
import { AgainButton } from "../../shared/pagebypage/AgainButton"

type Chip = Exclude<CaptionFilter, "all">
const hitsOf = (detail: PageDetail, query: string) => visibleCaptions(detail.imageCaptioning?.captions ?? [], "all", query).length

/**
 * Image descriptions around the book page (results look A, 23 Dec): the pages with what they need in words, the built
 * page with a numbered frame on every picture, and the page's pictures with their descriptions edited in place. A
 * picture can be seen larger where the page was.
 */
export function CaptionsPageByPage({ stepProps, surface, loading }: { stepProps: StepProps; surface: StageSurface; loading: boolean }) {
  const { label, plugin, pages } = stepProps
  const { t } = useLingui()
  const pageWords = usePageWords()
  const client = useQueryClient()
  const pageByPageHelp = usePageByPageHelp("captions")
  const [filter, setFilter] = useState<CaptionFilter>("all")
  const [search, setSearch] = useState("")
  const [open, setOpen] = useState<string | null>(null)
  const [larger, setLarger] = useState(false)
  const { retry } = surface
  const { isFailed } = surface.marks
  const running = useOptionalStageActivity("captions")?.isActive ?? false

  const pageIds = useMemo(() => new Set(pages.map((page) => page.pageId)), [pages])
  // A decorative picture has nothing to describe, so it never asks for anything and Update leaves it alone. The review
  // doesn't say which ones are decorative: their pages do. Until such a page is in, its pictures wait.
  const catalog = useOutputs(label).data?.outputs
  const withDecorative = useMemo(() => {
    const some = new Set(pages.filter((page) => page.decorativeCount > 0).map((page) => page.pageId))
    const wanted = new Set<string>()
    for (const output of catalog ?? []) {
      const home = output.identity.kind === "caption" && needsAttention(output) ? homeOf(output, pageIds) : null
      if (home && some.has(home)) wanted.add(home)
    }
    return wanted
  }, [catalog, pages, pageIds])
  const details = usePageDetails(label, pages, open, withDecorative)
  const hasRow = useCallback(
    (output: OutputStatus) => {
      const home = homeOf(output, pageIds)
      if (home === null) return false
      if (!needsAttention(output)) return true
      const detail = details.get(home)
      if (!detail) return !withDecorative.has(home)
      return !detail.imageCaptioning?.captions.some((entry) => entry.imageId === output.identity.id && entry.decorative === true)
    },
    [pageIds, details, withDecorative],
  )
  const review = useStageReview(label, "captions", { shows: hasRow })
  const { byKey, isWriting } = review
  const texts = useTextCatalog(label).data?.entries
  const textOf = useMemo(() => new Map((texts ?? []).map((entry) => [entry.id, entry.text])), [texts])

  // A run that stopped marks every page without descriptions; the review knows which of them have no picture to describe.
  const listAnyway = useCallback((pageId: string) => !review.ready && isFailed(pageId), [review.ready, isFailed])
  const book = useMemo(() => bookPictures(pages, byKey.values(), details, listAnyway), [pages, byKey, details, listAnyway])
  const failedCount = book.filter(({ page }) => isFailed(page.pageId)).length
  const bookPages = useMemo(() => book.map(({ page }) => page), [book])
  const stats = useCaptionStats(pages, isFailed)
  const total = book.reduce((sum, page) => sum + page.total, 0)
  const toDescribe = book.reduce((sum, page) => sum + undescribedOn(page), 0)
  const searchResult = useBatchedPageSearch(label, bookPages, search, hitsOf)
  const query = searchResult.active ? search : ""
  // The search also finds a page by its number or its words (develop's page jumper): such a page shows all its pictures.
  // A number that is a page's finds only that page, not every ID with the digit in it.
  const pageFound = useMemo(() => (query ? pageQueryMatcher(bookPages, query, (page) => page.textPreview ?? "") : () => false), [bookPages, query])
  const byNumber = /^\d+$/.test(query.trim()) && bookPages.some((page) => pageNumbersOf(page).includes(Number(query)))
  const queryOn = (page: PicturePage["page"]) => (pageFound(page) ? "" : query)
  const active: CaptionFilter = filter === "failed" && failedCount === 0 ? "all" : filter
  const pictureFilter: CaptionFilter = active === "failed" ? "all" : active

  // What a filter showed on the open page stays until the filter changes, so describing a picture in "To describe"
  // doesn't take it (or its page) away from under the cursor.
  const kept = useRef<{ filter: CaptionFilter; query: string; pages: Set<string>; pictures: Set<string> }>({ filter: active, query, pages: new Set(), pictures: new Set() })
  if (kept.current.filter !== active || kept.current.query !== query) kept.current = { filter: active, query, pages: new Set(), pictures: new Set() }
  const plain = active === "all" && !query
  const matches = (of: PicturePage) =>
    (active === "describe" ? undescribedOn(of) > 0 : pageMatchesCaptionFilter(of.page, active, isFailed)) && (!searchResult.active || pageFound(of.page) || (!byNumber && searchResult.matchesOn(of.page.pageId) > 0))
  const shownOn = (of: PicturePage): Picture[] => {
    const matching = new Set(picturesShown(of.pictures, pictureFilter, queryOn(of.page)).map((picture) => picture.id))
    return of.pictures.filter((picture) => matching.has(picture.id) || (of.page.pageId === open && kept.current.pictures.has(pictureKey(open, picture.id))))
  }
  /** How many pictures of a page the filters show; an unloaded page's summary knows it too. */
  const countOn = (of: PicturePage) =>
    of.loaded ? shownOn(of).length : searchResult.active && !pageFound(of.page) ? searchResult.matchesOn(of.page.pageId) : active === "describe" ? undescribedOn(of) : plain || active === "failed" ? of.total : captionCountFor(of.page, active)
  const shownPages = loading ? [] : plain ? book : book.filter((of) => matches(of) || (of.page.pageId === open && kept.current.pages.has(open)))

  const reasonWords = useReasonWords({ missing: t`Not described` })
  const describing = t`Describing…`
  const couldnt = t`Couldn't describe`
  const again = t`Describe again`
  const isEmpty = (picture: Picture) => !!picture.entry && picture.entry.decorative !== true && !picture.entry.caption.trim()
  const itemOf = (of: PicturePage, picture: Picture): PageItem => {
    const { id, number, entry, output } = picture
    const reason = reasonOf(output, isEmpty(picture))
    const text = (entry ? entry.caption : textOf.get(id))?.trim()
    return {
      key: pictureKey(of.page.pageId, id),
      placeId: id,
      badge: { number: of.total > 1 ? number : null, decorative: entry?.decorative === true },
      need:
        !reason || !output
          ? null
          : {
              text: text || t`Picture ${number}`,
              mark:
                isWriting(output) || (running && reason === "missing")
                  ? { kind: "busy", words: describing }
                  : reason === "missing" && isFailed(of.page.pageId)
                    ? { kind: "failed", words: couldnt }
                    : { kind: reason === "missing" ? "missing" : "check", words: reasonWords(reason) },
            },
    }
  }
  /** On a page with several sections each one says which it is, as beside its pictures. */
  const sectionNames = (page: PicturePage["page"]) => {
    const inBook = page.sections.filter((section) => !section.isPruned)
    if (inBook.length < 2) return undefined
    return new Map(inBook.map((section) => [section.sectionIndex, { id: null, name: t`Section ${section.sectionIndex + 1}`, missing: false }]))
  }
  const groupOf = (of: PicturePage, pictures: readonly Picture[], count: number): BookPageGroup => {
    const number = of.page.pageNumber
    const all = of.pictures.map((picture) => itemOf(of, picture))
    const items = new Set(pictures.map((picture) => pictureKey(of.page.pageId, picture.id)))
    return {
      key: of.page.pageId,
      page: of.page,
      title: pageWords.page(of.page),
      short: String(number),
      sub: t`${plural(count, { one: "# picture", other: "# pictures" })}`,
      marks: [
        // A page that failed while being described again still has its old descriptions.
        ...(isFailed(of.page.pageId) ? [{ kind: "failed" as const, words: undescribedOn(of) > 0 ? t`Not described` : t`Failed` }] : []),
        ...marksOf(all, {
          check: (count) => t`${plural(count, { one: "# to check", other: "# to check" })}`,
          missing: (count) => t`${plural(count, { one: "# not described", other: "# not described" })}`,
          busy: () => describing,
        }),
      ],
      items: all.filter((item) => items.has(item.key)),
      whole: sectionNames(of.page),
    }
  }
  const groups = loading ? null : shownPages.map((of) => groupOf(of, shownOn(of), countOn(of)))
  const needs = loading ? [] : plain && groups ? groups : book.map((of) => groupOf(of, of.pictures, of.total))
  const needCount = needs.reduce((sum, group) => sum + group.items.filter((item) => item.need).length, 0)
  const shownPictures = shownPages.reduce((sum, of) => sum + countOn(of), 0)

  const openItems = groups?.find((group) => group.key === open)?.items
  useEffect(() => {
    for (const group of groups ?? []) kept.current.pages.add(group.key)
    if (details.has(open ?? "")) for (const item of openItems ?? []) kept.current.pictures.add(item.key)
  })

  // The pages opened here keep their edits until they are saved, also when the person has gone on to another page.
  const [opened, setOpened] = useState<readonly string[]>([])
  if (open && !opened.includes(open)) setOpened([...opened, open])

  const changeFilter = useCallback((next: CaptionFilter) => setFilter(next), [])
  const showAll = useCallback(() => {
    setSearch("")
    setFilter("all")
  }, [])
  const chips: FilterChip<Chip>[] = [
    { value: "describe", label: t`To describe`, count: loading ? undefined : toDescribe },
    { value: "captioned", label: t`Captioned`, count: loading ? undefined : stats.described },
    { value: "decorative", label: t`Decorative`, count: loading ? undefined : stats.decorative },
    { value: "edited", label: t`Edited by you`, count: loading ? undefined : stats.edited },
    ...(failedCount > 0 ? [{ value: "failed" as const, label: t`Failed`, count: failedCount, tone: "attention" as const }] : []),
  ]
  const copy: NeedYouCopy = {
    title: t`${plural(needCount, { one: "# description needs you", other: "# descriptions need you" })}`,
    updating: (count) => t`${plural(count, { one: "Describing # more picture…", other: "Describing # more pictures…" })}`,
    updated: (count) => t`${plural(count, { one: "# description was written.", other: "# descriptions were written." })}`,
    replaceTitle: (count) => t`${plural(count, { one: "Replace your edit with a new description?", other: "Replace your # edits with new descriptions?" })}`,
    again,
    nameOf: (output) => textOf.get(output.identity.id)?.trim(),
  }
  const wordsFor = (reason: ReasonKind | null, mine: boolean, failed: boolean): ItemStateCopy => ({
    reason: !reason ? "" : failed && reason === "missing" ? couldnt : reasonWords(reason),
    make: failed ? t`Try again` : t`Describe`,
    again,
    replaceBody: mine ? t`A new description replaces what you wrote.` : t`A new description replaces this one.`,
    ...(failed && reason === "missing" ? { mark: "failed" as const } : {}),
  })

  const openLarger = useCallback(() => setLarger(true), [])
  const closeLarger = useCallback(() => {
    setLarger(false)
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-text-row][data-selected] [data-see-larger]")?.focus({ preventScroll: true }))
  }, [])
  const moving = useRef(false)
  const largerPicture = ({ page, key, pick }: MiddleAt) => {
    const pageIndex = shownPages.findIndex((of) => of.page.pageId === page)
    const here = pageIndex >= 0 ? shownOn(shownPages[pageIndex]) : []
    const index = Math.max(0, here.findIndex((picture) => picture.id === (key && imageIdOf(key))))
    const picture = here.at(index)
    const step = async (dir: 1 | -1) => {
      const next = here[index + dir]
      if (page && next) return pick(page, pictureKey(page, next.id))
      if (moving.current) return
      moving.current = true
      try {
        for (let at = pageIndex + dir; at >= 0 && at < shownPages.length; at += dir) {
          const of = shownPages[at]
          const detail = await client.fetchQuery(pageQueryOptions(label, of.page.pageId))
          const [now] = bookPictures([of.page], of.pictures.flatMap((known) => known.output ?? []), new Map([[of.page.pageId, detail]]), isFailed)
          const found = picturesShown(now?.pictures ?? [], pictureFilter, queryOn(of.page)).at(dir === 1 ? 0 : -1)
          if (found) return pick(of.page.pageId, pictureKey(of.page.pageId, found.id))
        }
      } catch {
        // The next page didn't load: stay on this picture.
      } finally {
        moving.current = false
      }
    }
    return (
      <LargerPicture
        label={label}
        imageId={picture?.id ?? null}
        position={shownPages.slice(0, Math.max(0, pageIndex)).reduce((sum, of) => sum + countOn(of), 0) + index + 1}
        total={shownPictures}
        hasPrevious={index > 0 || pageIndex > 0}
        hasNext={index < here.length - 1 || pageIndex < shownPages.length - 1}
        onUnpicked={page && picture && pictureKey(page, picture.id) !== key ? () => pick(page, pictureKey(page, picture.id)) : null}
        onStep={(dir) => void step(dir)}
        onClose={closeLarger}
      />
    )
  }

  const describeMissing = { run: retry.run, disabled: !retry.canRun, reason: retry.reason ?? undefined }
  return (
    <BookPageScreen
      stepProps={stepProps}
      def={{
        stage: "captions",
        scope: "book",
        header: {
          title: getStageLabelI18n("captions"),
          help: pageByPageHelp,
          search: {
            value: search,
            onChange: setSearch,
            placeholder: t`Search descriptions, pages, IDs`,
            matches: searchResult.active ? { shown: shownPictures, total } : undefined,
          },
          searchWidth: 250,
          chips: { options: chips, value: active === "all" ? null : active, onChange: (next) => changeFilter(next ?? "all"), ariaLabel: t`Show pictures` },
          rerun: (
            <AgainButton stage="captions" review={review} tip={again} run={retry.run} disabled={!retry.canRun}>
              <Trans>Describe again</Trans>
            </AgainButton>
          ),
        },
        notice: (
          <ResultsStatusRow
            look="notice"
            loading={loading}
            label={label}
            slug={plugin.slug}
            hex={plugin.hex}
            streams
            outcome={{ pages, retry, onShowFailed: () => changeFilter("failed"), onOpenPage: () => {} }}
          />
        ),
        groups,
        needs,
        summary: loading ? null : t`${plural(shownPages.length, { one: "# page", other: "# pages" })} · ${plural(shownPictures, { one: "# picture", other: "# pictures" })}`,
        listLabel: t`Pages with pictures`,
        onShowAll: showAll,
        onPage: setOpen,
        review,
        copy,
        incomplete: toDescribe > 0,
        middle: larger && shownPages.length > 0 ? largerPicture : null,
        renderPage: (at) =>
          opened.map((pageId) => {
            const of = book.find(({ page }) => page.pageId === pageId)
            return (
              of && (
                <CaptionPageRows
                  key={pageId}
                  label={label}
                  hex={plugin.hex}
                  of={of}
                  at={at.group?.key === pageId ? at : null}
                  review={review}
                  wordsFor={wordsFor}
                  running={running}
                  failed={isFailed(pageId)}
                  locked={surface.locked}
                  describeMissing={describeMissing}
                  onLarger={openLarger}
                />
              )
            )
          }),
        empty: (
          <NoMatches
            query={search}
            noun={t`descriptions`}
            total={total}
            filtered={active !== "all"}
            reason={
              active === "describe"
                ? t`Every picture has a description.`
                : active === "captioned"
                  ? t`No picture has a description yet.`
                  : active === "decorative"
                  ? t`No picture is marked decorative.`
                  : active === "edited"
                    ? t`You haven't changed any description yet.`
                    : active === "failed"
                      ? t`No failed pages left.`
                      : undefined
            }
            onClear={showAll}
          />
        ),
        noPage: null,
        extra: surface.dialogs,
      }}
    />
  )
}
