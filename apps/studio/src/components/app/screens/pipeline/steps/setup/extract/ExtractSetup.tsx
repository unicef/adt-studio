import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { BookOpen, Copy, FileText, Images, Sparkles } from "lucide-react"
import { getImageThumbnailUrl, getPageThumbnailUrl, getSourcePdfThumbnailUrl } from "@/api/client"
import { useAnnouncer } from "@/components/a11y/LiveRegionAnnouncer"
import { useBookConfig } from "@/hooks/use-book-config"
import { useSourcePdfInfo } from "@/hooks/use-source-pdf-info"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { usePipelineNavigation } from "@/components/app/screens/pipeline/shared/usePipelineNavigation"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { cn } from "@/lib/utils"
import type { SpreadReview } from "../../extract/useSpreadReview"
import { ExtractPageInspector, ExtractResults } from "../../extract/results/ExtractResults"
import { AiCheckSurface } from "../../extract/prune-review/second-opinion/AiCheck"
import { useSecondOpinion } from "../../extract/prune-review/second-opinion/useSecondOpinion"
import type { Opinion } from "../../extract/prune-review/second-opinion/opinionStore"
import type { FilteredImage } from "../../extract/prune-review/useFilteredImages"
import { ResultsScreen } from "../../shared/results/ResultsScreen"
import { ResultList } from "../../shared/results/ResultList"
import { PAGE_CARD } from "../../shared/results/ItemCard"
import { deskColumns } from "../../shared/results/layout"
import type { StageResultsDef } from "../../shared/results/types"
import { LensBar, type Lens } from "../LensBar"
import { SETUP_QUIET, SetupStatusRow } from "../SetupStatusRow"
import { HINTS, STAGE_LINE } from "../copy"
import { PageRangePopover } from "../PageRangePopover"
import { useSetupActions } from "../useSetupActions"
import { LISTS } from "../checkStore"
import { pageNumbersOf, useSetupChecks, type KeptPicture } from "../useSetupChecks"
import type { CheckLens, SetupCheck } from "../buildSetupChecks"
import { DecisionPane } from "../decisions/DecisionPane"
import { PictureDecision, type PictureDecided } from "../decisions/PictureDecision"
import { SpreadDecision } from "../decisions/SpreadDecision"
import { TextDecision } from "../decisions/TextDecision"
import { OutOfRangeCard, PageName, SetupPageCard, type CardMark } from "../lists/PageCards"
import { PictureGroups } from "../lists/PictureGroups"
import { SpreadPairs } from "../lists/SpreadPairs"
import { useSetupGuide } from "../guide/useSetupGuide"

export type ExtractSetupProps = ComponentProps<typeof ExtractResults> & { spreads: SpreadReview }

type LensKey = "pages" | "spreads" | "pictures" | "text"
const LENSES: readonly LensKey[] = ["pages", "spreads", "pictures", "text"]

type PageItem = { kind: "page"; key: string; page: PipelinePage } | { kind: "range"; key: string; from: number; to: number }

/** The selection key of a check (lists and panes use `spread:` · `pic:` · `text:` keys). */
function keyOfCheck(check: SetupCheck): string {
  return check.lens === "spreads" ? `spread:${check.itemKey}` : check.lens === "pictures" ? `pic:${check.itemKey}` : `text:${check.itemKey}`
}
function checkIdOfKey(key: string | null): string | null {
  if (!key) return null
  if (key.startsWith("spread:")) return `spreads:${key.slice(7)}`
  if (key.startsWith("pic:")) return `pictures:${key.slice(4)}`
  if (key.startsWith("text:")) return `text:${key.slice(5)}`
  return null
}
const LENS_OF_CHECK: Record<CheckLens, LensKey> = { spreads: "spreads", pictures: "pictures", text: "text", parts: "pages" }

/** PDF pages outside the range in use: one card each, more than six in a row become one card (design §3.2). */
function outsideRanges(start: number, end: number, total: number): Array<{ from: number; to: number }> {
  const runs: Array<{ from: number; to: number }> = []
  const add = (from: number, to: number) => {
    if (from > to) return
    if (to - from + 1 > 6) runs.push({ from, to })
    else for (let page = from; page <= to; page++) runs.push({ from: page, to: page })
  }
  add(1, start - 1)
  add(end + 1, total)
  return runs
}

/** Lab `exbstate` AI answers (simulated) for the AI line. */
const SIM_VERDICTS = ["keep", "unsure", "remove", "remove"] as const

function focusHeading() {
  let tries = 0
  const run = () => {
    const heading = document.querySelector<HTMLElement>("[data-decision-heading]")
    if (heading) heading.focus({ preventScroll: true })
    else if (tries++ < 10) requestAnimationFrame(run)
  }
  requestAnimationFrame(run)
}

/**
 * Lab `setupux` a, Extract (extract-sectioning design §3.1–§3.2): the Review desk frame whose toolbar is the stage's
 * four lenses (Pages, Spreads, Pictures, Text), each with this book's numbers and a tick or "n to check"; one status
 * row with **Check next**; decisions in the side pane with what they change. Also serves the Setup guide's steps 1–4
 * (lab `setupux` b: the guide picks the lens, the rail and the status row).
 */
export function ExtractSetup({ spreads, ...props }: ExtractSetupProps) {
  const { stepProps, loading, retry, resume, problem, dialogs, headerActions } = props
  const { label, plugin, pages } = stepProps
  const { t, i18n } = useLingui()
  const navigate = useNavigate()
  const search = useSearch({ strict: false }) as { lens?: unknown; sel?: unknown; page?: unknown }
  const nav = usePipelineNavigation(label)
  const { announce } = useAnnouncer()
  const { data: pdf } = useSourcePdfInfo(label)
  const { data: bookConfig } = useBookConfig(label)
  const checks = useSetupChecks(label, pages, spreads, { blocked: loading })
  const actions = useSetupActions(label, checks)
  const repeatOf = useCallback((item: FilteredImage) => checks.ranks.get(item.key)?.signals.repeat ?? null, [checks.ranks])
  const opinion = useSecondOpinion(label, repeatOf)
  const storyboardBuilt = pages.some((page) => page.hasRendering)
  const guide = useSetupGuide({ label, slug: "extract", hex: plugin.hex, pages, checks, sectioned: pages.some((page) => page.sectionCount > 0), storyboardBuilt })
  const [rangeOpen, setRangeOpen] = useState(false)

  // ── where we are: the lens (`?lens=`, or the guide's step) and the selected item (`?sel=`) ──
  const requestedLens = typeof search.lens === "string" && (LENSES as readonly string[]).includes(search.lens) ? (search.lens as LensKey) : null
  const lens: LensKey = guide.active && guide.lens && (LENSES as readonly string[]).includes(guide.lens) ? (guide.lens as LensKey) : (requestedLens ?? "pages")
  const sel = typeof search.sel === "string" ? search.sel : null
  const go = useCallback(
    (next: { lens?: LensKey; sel?: string | null }) =>
      void navigate({
        to: "/pipeline/$label/$step",
        params: { label, step: plugin.slug },
        search: (prev: Record<string, unknown>) => ({ ...prev, ...(next.lens && !guide.active ? { lens: next.lens } : {}), sel: next.sel ?? undefined }),
        replace: true,
      }),
    [navigate, label, plugin.slug, guide.active],
  )

  // ── facts ──
  const config = (bookConfig?.config ?? {}) as Record<string, unknown>
  const pdfTotal = pdf?.pageCount ?? 0
  const start = config.start_page != null ? Number(config.start_page) : 1
  const end = pdfTotal > 0 ? Math.min(pdfTotal, config.end_page != null ? Number(config.end_page) : pdfTotal) : (config.end_page != null ? Number(config.end_page) : 0)
  const words = pages.reduce((sum, page) => sum + (page.wordCount ?? 0), 0)
  const keptCount = pages.reduce((sum, page) => sum + (page.keptImageCount ?? page.imageCount), 0)
  const leftOutCount = pages.reduce((sum, page) => sum + (page.filteredImageCount ?? 0), 0)
  const extract = checks.count("extract")

  // ── lists ──
  const pageItems = useMemo<PageItem[]>(
    () => [
      ...pages.map((page) => ({ kind: "page" as const, key: `page:${page.pageId}`, page })),
      ...(pdfTotal > 0 ? outsideRanges(start, end, pdfTotal).map((run) => ({ kind: "range" as const, key: `range:${run.from}-${run.to}`, from: run.from, to: run.to })) : []),
    ],
    [pages, pdfTotal, start, end],
  )
  const textPages = useMemo(() => [...pages].sort((a, b) => Number(!!b.extractionWarning) - Number(!!a.extractionWarning) || a.pageNumber - b.pageNumber), [pages])
  // Membership of the picture groups is stable for the visit (a brought-back picture stays, restyled; §2.9).
  const checkKeys = useRef<Set<string> | null>(null)
  if (!checkKeys.current && !checks.picturesPending) checkKeys.current = new Set(checks.checks.filter((check) => check.lens === "pictures").map((check) => check.itemKey))
  const pictureChecks = checks.filtered.items.filter((item) => checkKeys.current?.has(item.key))
  const otherLeftOut = checks.filtered.items.filter((item) => !checkKeys.current?.has(item.key))
  const filteredKeys = new Set(checks.filtered.items.map((item) => item.key))
  const inBook = checks.kept.filter((picture) => !filteredKeys.has(picture.key))
  const checkById = useMemo(() => new Map(checks.checks.map((check) => [check.id, check])), [checks.checks])

  const keysOf = (target: LensKey): string[] =>
    target === "pages"
      ? pageItems.map((item) => item.key)
      : target === "text"
        ? textPages.map((page) => `text:${page.pageId}`)
        : target === "spreads"
          ? checks.spreadItems.map((item) => `spread:${item.lead}`)
          : [...pictureChecks, ...otherLeftOut].map((item) => `pic:${item.key}`).concat(inBook.map((picture) => `kept:${picture.key}`))
  const lensKeys = keysOf(lens)
  const firstOpenInLens = checks.checks.find((check) => LENS_OF_CHECK[check.lens] === lens && !check.done)
  const selectedKey = sel && lensKeys.includes(sel) ? sel : firstOpenInLens ? keyOfCheck(firstOpenInLens) : (lensKeys[0] ?? null)
  const currentCheck = checkById.get(checkIdOfKey(selectedKey) ?? "") ?? null

  // ── check next / after a decision ──
  const moveTo = useCallback(
    (check: SetupCheck | null) => {
      if (!check) {
        requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-setup-primary]")?.focus())
        return
      }
      go({ lens: LENS_OF_CHECK[check.lens], sel: keyOfCheck(check) })
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-setup-key="${CSS.escape(keyOfCheck(check))}"]`)?.scrollIntoView({ block: "nearest" }))
      focusHeading()
    },
    [go],
  )
  const nextAfter = useCallback(
    (current: SetupCheck | null) => {
      const after = current?.id ?? null
      const sameLens = current ? checks.checks.filter((check) => check.lens === current.lens) : []
      const index = current ? sameLens.findIndex((check) => check.id === current.id) : -1
      const inLens = sameLens.slice(index + 1).find((check) => !check.done && check.id !== after)
      const next = inLens ?? checks.nextOpen(after, "extract")
      return next && next.id !== after ? next : null
    },
    [checks],
  )
  const decided = useCallback(
    (words: string, current: SetupCheck | null) => {
      const left = Math.max(0, extract.open - (current && !current.done ? 1 : 0))
      announce(`${words} ${left > 0 ? t`${left} of ${extract.total} left to check.` : t`Nothing left to check.`}`, "polite")
      moveTo(nextAfter(current))
    },
    [announce, extract.open, extract.total, moveTo, nextAfter, t],
  )
  const checkNext = useCallback(() => moveTo(checks.nextOpen(currentCheck?.id ?? null, "extract")), [moveTo, checks, currentCheck])

  // Lab `exbstate` ai-intro: the AI second look opens on its intro.
  const aiIntro = checks.simulated === "ai-intro"
  useEffect(() => {
    if (aiIntro) opinion.setView("intro")
    // Once per simulated state.
  }, [aiIntro]) 

  const simAnswers = checks.simulated && /^ai-(running|background|panel-done|done|other-language)$/.test(checks.simulated)
  const opinionOf = (item: FilteredImage): Opinion | null => {
    if (simAnswers) {
      const index = pictureChecks.findIndex((entry) => entry.key === item.key)
      if (index < 0 || (checks.simulated === "ai-running" && index % 2 === 1)) return null
      return { verdict: SIM_VERDICTS[index % 4], category: "illustration", reasoning: t`Simulated answer.`, modelId: "simulated", at: 0 }
    }
    return opinion.opinionOf(item)
  }

  const position = (check: SetupCheck | null) => {
    if (!check) return null
    const list = checks.checks.filter((entry) => entry.lens === check.lens)
    return { index: list.findIndex((entry) => entry.id === check.id) + 1, total: list.length }
  }
  const stepIn = (delta: number) => {
    const index = selectedKey ? lensKeys.indexOf(selectedKey) : -1
    const target = lensKeys[index + delta]
    return target ? () => go({ sel: target }) : null
  }
  const backToList = () => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-setup-key="${CSS.escape(selectedKey ?? "")}"], [data-result-key="${CSS.escape(selectedKey ?? "")}"]`)?.focus())

  // ── the pane ──
  let pane: ReactNode = null
  if (selectedKey?.startsWith("pic:")) {
    const item = checks.filtered.items.find((entry) => `pic:${entry.key}` === selectedKey)
    if (item) {
      const stored: PictureDecided = item.restored ? "back" : checks.store.has(LISTS.picturesKeptOut, item.key) ? "kept" : null
      const context = checks.filtered.contexts.get(item.pageId)
      pane = (
        <PictureDecision
          key={item.key}
          label={label}
          item={item}
          rank={checks.ranks.get(item.key)}
          kept={context?.kept ?? []}
          pageSize={context?.pageSize ?? null}
          opinion={opinionOf(item)}
          onAskAi={() => void opinion.ask([item])}
          asking={opinion.running}
          decided={stored}
          onBringBack={() => {
            actions.bringBack(item)
            decided(t`Brought back.`, currentCheck)
          }}
          onKeepOut={() => {
            actions.keepOut(item)
            decided(t`Kept out.`, currentCheck)
          }}
          position={position(currentCheck)}
          onPrev={stepIn(-1)}
          onNext={stepIn(1)}
          onOpenPage={() => openPage(item.pageId)}
          onNextCheck={checkNext}
          onEscape={backToList}
          busy={checks.filtered.busy.has(item.key)}
          error={actions.error?.message ?? null}
        />
      )
    }
  } else if (selectedKey?.startsWith("kept:")) {
    const picture = inBook.find((entry) => `kept:${entry.key}` === selectedKey)
    if (picture) pane = <KeptPicturePane label={label} picture={picture} onLeaveOut={() => actions.leaveOutKept(picture)} onOpenPage={() => openPage(picture.pageId)} onPrev={stepIn(-1)} onNext={stepIn(1)} busy={actions.busy} />
  } else if (selectedKey?.startsWith("spread:")) {
    const item = checks.spreadItems.find((entry) => `spread:${entry.lead}` === selectedKey)
    if (item)
      pane = (
        <SpreadDecision
          key={selectedKey}
          label={label}
          item={item}
          onJoin={() => {
            actions.joinSpread(item.lead)
            decided(t`Joined.`, currentCheck)
          }}
          onKeepApart={() => {
            actions.keepApart(item.lead, item.state === "joined")
            decided(t`Kept as two pages.`, currentCheck)
          }}
          position={position(currentCheck)}
          onPrev={stepIn(-1)}
          onNext={stepIn(1)}
          onNextCheck={checkNext}
          onEscape={backToList}
          busy={actions.busy}
          error={actions.error?.message ?? null}
        />
      )
  } else if (selectedKey?.startsWith("text:")) {
    const page = pages.find((entry) => `text:${entry.pageId}` === selectedKey)
    if (page)
      pane = (
        <TextDecision
          key={selectedKey}
          label={label}
          page={page}
          title={(() => {
            const [first, second] = pageNumbersOf(page)
            return second != null ? t`Pages ${first}–${second}` : t`Page ${first}`
          })()}
          checked={checks.store.has(LISTS.textOk, page.pageId)}
          onTextOk={() => {
            actions.setTextOk(page.pageId, true)
            if (page.extractionWarning) decided(t`Text checked.`, currentCheck)
          }}
          onNotChecked={() => actions.setTextOk(page.pageId, false)}
          onOpenPage={() => openPage(page.pageId)}
          position={position(currentCheck)}
          onPrev={stepIn(-1)}
          onNext={stepIn(1)}
          onNextCheck={checkNext}
          onEscape={backToList}
        />
      )
  } else if (selectedKey?.startsWith("range:")) {
    const item = pageItems.find((entry) => entry.key === selectedKey)
    if (item?.kind === "range") pane = <OutOfRangePane label={label} from={item.from} to={item.to} onAdd={() => setRangeOpen(true)} />
  } else if (selectedKey?.startsWith("page:")) {
    const pageId = selectedKey.slice(5)
    pane = <ExtractPageInspector label={label} hex={plugin.hex} pageId={pageId} size="peek" nav={{ onPrev: stepIn(-1), onNext: stepIn(1), onOpenPage: () => openPage(pageId), goTo: (target) => go({ sel: `page:${target}` }) }} problem={problem} retry={retry} />
  }

  function openPage(pageId: string) {
    void navigate({ to: "/pipeline/$label/$step", params: { label, step: plugin.slug }, search: (prev: Record<string, unknown>) => ({ ...prev, page: pageId }) })
  }

  // ── the list ──
  const pageMarks = (page: PipelinePage): CardMark[] => {
    const marks: CardMark[] = []
    if (page.extractionWarning && !checks.store.has(LISTS.textOk, page.pageId)) marks.push({ key: "text", label: t`Text to check`, tone: "check" })
    if (checks.spreadItems.some((item) => item.state === "suggested" && item.lead === page.pageNumber)) marks.push({ key: "spread", label: t`Spread?`, tone: "check" })
    const open = checks.checks.filter((check) => check.lens === "pictures" && check.pageId === page.pageId && !check.done).length
    if (open > 0) marks.push({ key: "pics", label: t`${plural(open, { one: "# left out to check", other: "# left out to check" })}`, tone: "check" })
    return marks
  }
  const pageStat = (page: PipelinePage) => {
    const pictures = page.keptImageCount ?? page.imageCount
    return `${t`${plural(page.wordCount ?? 0, { one: "# word", other: "# words" })}`} · ${t`${plural(pictures, { one: "# picture", other: "# pictures" })}`}`
  }
  const pageCard = (page: PipelinePage, selected: boolean, textLines: 2 | 3 = 2) => {
    const marks = pageMarks(page)
    return (
      <SetupPageCard
        src={getPageThumbnailUrl(label, page.pageId, 400)}
        title={<PageName numbers={pageNumbersOf(page)} />}
        stat={pageStat(page)}
        text={page.textPreview?.replace(/\n/g, " ") || t`No text on this page`}
        marks={textLines === 3 ? marks.filter((mark) => mark.key === "text").map((mark) => (page.extractionWarning ? { ...mark, label: t`Read from the picture` } : mark)) : marks}
        tone={marks.length > 0 ? "check" : "plain"}
        selected={selected}
        textLines={textLines}
      />
    )
  }
  const grid = { min: 190, max: 460, heightOf: PAGE_CARD.heightOf }
  let list: ReactNode
  if (lens === "pages")
    list = (
      <ResultList
        items={pageItems}
        skeletonCount={pageItems.length}
        keyOf={(item) => item.key}
        mode="grid"
        grid={grid}
        selectedKey={selectedKey}
        selectOnMove
        onSelect={(key) => go({ sel: key })}
        onActivate={focusHeading}
        onOpen={(key) => key.startsWith("page:") && openPage(key.slice(5))}
        renderItem={(item, { selected }) =>
          item.kind === "page" ? pageCard(item.page, selected) : <OutOfRangeCard label={label} from={item.from} to={item.to} src={getSourcePdfThumbnailUrl(label, item.from, 300)} selected={selected} onAdd={() => setRangeOpen(true)} />
        }
        renderSkeleton={() => <SetupPageCard skeleton />}
        ariaLabel={t`Pages`}
      />
    )
  else if (lens === "text")
    list = (
      <ResultList
        items={textPages}
        skeletonCount={textPages.length}
        keyOf={(page) => `text:${page.pageId}`}
        mode="grid"
        grid={grid}
        selectedKey={selectedKey}
        selectOnMove
        onSelect={(key) => go({ sel: key })}
        onActivate={focusHeading}
        renderItem={(page, { selected }) => pageCard(page, selected, 3)}
        renderSkeleton={() => <SetupPageCard skeleton />}
        ariaLabel={t`Text of each page`}
      />
    )
  else if (lens === "spreads") list = <SpreadPairs label={label} items={checks.spreadItems} selectedKey={selectedKey} onSelect={(key) => go({ sel: key })} onMark={() => spreads.openPicker("all")} />
  else
    list = (
      <PictureGroups
        label={label}
        toCheck={pictureChecks}
        leftOut={otherLeftOut}
        inBook={inBook}
        stateOf={(item) => ({ done: item.restored || checks.store.has(LISTS.picturesKeptOut, item.key), decided: item.restored ? "back" : checks.store.has(LISTS.picturesKeptOut, item.key) ? "kept" : null })}
        selectedKey={selectedKey}
        onSelect={(key) => go({ sel: key })}
        totals={{ found: keptCount + leftOutCount, kept: keptCount, leftOut: leftOutCount }}
        pending={checks.picturesPending}
      />
    )

  // ── lenses (toolbar) ──
  const mark = (key: CheckLens): Lens<LensKey>["mark"] => (key === "pictures" && checks.picturesPending ? "checking" : checks.byLens[key].open > 0 ? checks.byLens[key].open : "fine")
  const pagesNumber = String(pages.length)
  const lenses: Lens<LensKey>[] = [
    { key: "pages", icon: FileText, name: t`Pages`, number: pagesNumber, mark: "fine", ariaLabel: t`Pages, ${pages.length}` },
    {
      key: "spreads",
      icon: Copy,
      name: t`Spreads`,
      number: checks.spreadItems.length > 0 ? String(checks.spreadItems.length) : undefined,
      mark: mark("spreads"),
      ariaLabel: checks.byLens.spreads.open > 0 ? t`Spreads, ${plural(checks.byLens.spreads.open, { one: "# to check", other: "# to check" })}` : t`Spreads, nothing to check`,
    },
    {
      key: "pictures",
      icon: Images,
      name: t`Pictures`,
      number: `${t`${plural(keptCount, { one: "# kept", other: "# kept" })}`} · ${t`${plural(leftOutCount, { one: "# left out", other: "# left out" })}`}`,
      mark: mark("pictures"),
      ariaLabel: `${t`Pictures`}, ${t`${plural(keptCount, { one: "# kept", other: "# kept" })}`}, ${t`${plural(leftOutCount, { one: "# left out", other: "# left out" })}`}, ${checks.byLens.pictures.open > 0 ? t`${plural(checks.byLens.pictures.open, { one: "# to check", other: "# to check" })}` : t`nothing to check`}`,
    },
    {
      key: "text",
      icon: BookOpen,
      name: t`Text`,
      number: t`${plural(words, { one: "# word", other: "# words" })}`,
      mark: mark("text"),
      ariaLabel: checks.byLens.text.open > 0 ? t`Text, ${plural(checks.byLens.text.open, { one: "# to check", other: "# to check" })}` : t`Text, nothing to check`,
    },
  ]
  const aiItems = pictureChecks.filter((item) => !item.restored)
  const aiProgress = opinion.progress
  const lensAction =
    lens === "pages" ? (
      <PageRangePopover label={label} start={start} end={end} total={pdfTotal} open={rangeOpen} onOpenChange={setRangeOpen} onRead={retry.run} disabled={!retry.canRun} />
    ) : lens === "spreads" ? (
      <button type="button" onClick={() => spreads.openPicker("all")} className="inline-flex h-8 shrink-0 items-center rounded-lg border bg-card px-2.5 text-[12px] font-medium hover:bg-muted">
        <Trans>Mark a spread yourself</Trans>
      </button>
    ) : lens === "pictures" ? (
      <button
        type="button"
        disabled={aiItems.length === 0 && !opinion.running}
        onClick={() => opinion.setView(opinion.running ? "live" : "intro")}
        className="inline-grid h-8 shrink-0 items-center rounded-lg border bg-card px-2.5 text-[12px] font-medium hover:bg-muted disabled:opacity-50"
      >
        {/* Same width running or not (design §2.4). */}
        <span aria-hidden className="invisible col-start-1 row-start-1 inline-flex items-center gap-1.5 whitespace-nowrap">
          <Sparkles className="size-3.5" />
          {t`AI is looking, ${aiProgress?.total ?? 12} of ${aiProgress?.total ?? 12}`}
        </span>
        <span className="col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 whitespace-nowrap">
          <Sparkles aria-hidden className="size-3.5" />
          {opinion.running && aiProgress ? t`AI is looking, ${aiProgress.done} of ${aiProgress.total}` : <Trans>AI second look</Trans>}
        </span>
      </button>
    ) : null

  // ── status row (design §2.3) ──
  const doneCount = extract.total - extract.open
  const checkNextLabel = t`Check next · ${Math.min(doneCount + 1, Math.max(1, extract.total))} of ${extract.total}`
  const nextLabel = t`Next: ${getStageLabelI18n("sectioning")}`
  const backLabel = t`Back to Storyboard`
  const labels = [checkNextLabel, nextLabel, backLabel]
  const fact = t`${plural(pages.length, { one: "# page read", other: "# pages read" })}`
  const quietRead = (
    <button type="button" onClick={retry.run} disabled={!retry.canRun} className={SETUP_QUIET}>
      <Trans>Read again</Trans>
    </button>
  )
  const statusLine =
    extract.open > 0 ? (
      <SetupStatusRow
        tone="amber"
        count={extract.open}
        hex={plugin.hex}
        fact={`${fact} · ${t`${plural(extract.open, { one: "# thing to check", other: "# things to check" })}`}`}
        hint={checks.picturesPending ? i18n._(HINTS.loadingPictures) : i18n._(HINTS.extractChecks)}
        quiet={
          <>
            {quietRead}
            <button type="button" onClick={() => nav.openStep("sectioning")} className={SETUP_QUIET}>
              <Trans>Go to Sectioning</Trans>
            </button>
          </>
        }
        primary={{ label: checkNextLabel, onClick: checkNext, labels }}
      />
    ) : (
      <SetupStatusRow
        tone="done"
        hex={plugin.hex}
        fact={t`${plural(pages.length, { one: "# page read from your PDF", other: "# pages read from your PDF" })}`}
        hint={checks.picturesPending ? i18n._(HINTS.loadingPictures) : storyboardBuilt ? i18n._(HINTS.storyboardBuilt) : i18n._(HINTS.extractFine)}
        quiet={
          <>
            {quietRead}
            {storyboardBuilt && (
              <button type="button" onClick={() => nav.openStep("sectioning")} className={SETUP_QUIET}>
                <Trans>Go to Sectioning</Trans>
              </button>
            )}
          </>
        }
        primary={storyboardBuilt ? { label: backLabel, onClick: nav.openWorkspace, labels } : { label: nextLabel, onClick: () => nav.openStep("sectioning"), labels }}
      />
    )

  const desk = (
    <div className="grid h-full min-h-0 gap-3" style={{ gridTemplateColumns: deskColumns("cards") }}>
      <div role="tabpanel" id="extract-lens-panel" aria-labelledby={`lens-${lens}`} className="relative min-h-0 min-w-0">
        {list}
      </div>
      <div data-results-pane="" role="region" aria-label={t`Selected item`} className="@container/pane min-h-0 min-w-0 pb-24 min-[1200px]:pb-3.5">
        {pane}
      </div>
    </div>
  )

  const lensSub =
    lens === "pictures"
      ? `${t`${plural(leftOutCount, { one: "# was left out.", other: "# were left out." })}`} ${t`${plural(checks.byLens.pictures.open, { one: "# could matter.", other: "# could matter." })}`}`
      : lens === "spreads"
        ? checks.spreadItems.length === 0
          ? t`No pictures run across two pages.`
          : undefined
        : undefined

  const def: StageResultsDef<PipelinePage> = {
    slug: plugin.slug,
    hex: plugin.hex,
    layout: "cards",
    title: guide.active ? guide.title : getStageLabelI18n("extract"),
    count: guide.active ? guide.progress : pdfTotal > 0 ? t`${plural(pages.length, { one: `# page from a ${pdfTotal}-page PDF`, other: `# pages from a ${pdfTotal}-page PDF` })}` : t`${plural(pages.length, { one: "# page", other: "# pages" })}`,
    help: { title: t`How extract works`, body: `${i18n._(STAGE_LINE.extract)} ${i18n._(HINTS.rememberedHere)}` },
    actions: headerActions,
    extra: (
      <>
        {dialogs}
        <AiCheckSurface label={label} hex={plugin.hex} opinion={opinion} items={aiItems} onReview={(item) => moveTo(checkById.get(`pictures:${item.key}`) ?? null)} accessNote />
      </>
    ),
    status: { finished: { fact }, outcome: { pages, retry, resume }, line: guide.active ? guide.statusLine : statusLine },
    toolbarLeft: guide.active ? guide.question(lensSub) : <LensBar lenses={lenses} value={lens} onChange={(key) => go({ lens: key, sel: null })} label={t`What Extract did to this book`} panelId="extract-lens-panel" />,
    toolbarRight: lensAction,
    items: loading ? null : pages,
    skeletonCount: Math.max(1, pages.length || 12),
    keyOf: (page) => page.pageId,
    pageOf: (page) => page.pageId,
    ariaLabel: t`Pages`,
    listGrid: grid,
    renderItem: (page, { selected }) => pageCard(page, selected),
    renderSkeleton: () => <SetupPageCard skeleton />,
    inspector: (pageId, size, inspectorNav) => <ExtractPageInspector label={label} hex={plugin.hex} pageId={pageId} size={size} nav={inspectorNav} problem={problem} retry={retry} />,
    railPages: pages,
    railThumb: (pageId) => getPageThumbnailUrl(label, pageId, 120),
    body: loading ? undefined : guide.active && guide.body !== undefined ? guide.body : desk,
    sideRail: guide.active ? guide.sideRail : undefined,
  }
  return <ResultsScreen stepProps={stepProps} def={def} />
}

/** A kept picture (design §3.2): Leave it out · Crop it (cropping lives in the page view's picture tools). */
function KeptPicturePane({ label, picture, onLeaveOut, onOpenPage, onPrev, onNext, busy }: { label: string; picture: KeptPicture; onLeaveOut: () => void; onOpenPage: () => void; onPrev: (() => void) | null; onNext: (() => void) | null; busy: boolean }) {
  const { t } = useLingui()
  return (
    <DecisionPane
      heading={t`Picture ${picture.number} on page ${picture.pageNumber}`}
      chip={
        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
          <Trans>In the book</Trans>
        </span>
      }
      onPrev={onPrev}
      onNext={onNext}
      onOpenPage={onOpenPage}
      preview={
        <div className="absolute inset-3 flex items-center justify-center">
          <img src={getImageThumbnailUrl(label, picture.imageId, 600)} alt="" className="max-h-full max-w-full rounded-sm bg-white object-contain shadow-sm" />
        </div>
      }
      body={null}
      choices={[
        { key: "out", label: <Trans>Leave it out</Trans>, onClick: onLeaveOut, disabled: busy },
        { key: "crop", label: <Trans>Crop it</Trans>, onClick: onOpenPage },
      ]}
      changes={t`Left out, it is not in the Storyboard and gets no description. You can bring it back later.`}
    />
  )
}

/** PDF pages outside the range (design §3.2): not in the book, with the way back. */
function OutOfRangePane({ label, from, to, onAdd }: { label: string; from: number; to: number; onAdd: () => void }) {
  const { t } = useLingui()
  return (
    <DecisionPane
      heading={from === to ? t`PDF page ${from}` : t`PDF pages ${from}–${to}`}
      chip={
        <span className="shrink-0 rounded-full border border-dashed px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
          <Trans>Not in the book</Trans>
        </span>
      }
      preview={
        <div className="absolute inset-3 flex items-center justify-center">
          <img src={getSourcePdfThumbnailUrl(label, from, 600)} alt={t`PDF page ${from}`} className={cn("max-h-full max-w-full bg-white object-contain opacity-70 shadow-sm grayscale")} />
        </div>
      }
      body={
        <p className="text-[0.9em] text-muted-foreground">
          <Trans>This page of the PDF is outside the pages you use, so it is not read.</Trans>
        </p>
      }
      choices={[{ key: "add", label: <Trans>Add it to the book</Trans>, onClick: onAdd }]}
      changes={t`Reading again rebuilds everything made from this book.`}
    />
  )
}
