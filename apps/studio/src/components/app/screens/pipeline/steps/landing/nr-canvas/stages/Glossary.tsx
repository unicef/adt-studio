import { useMemo } from "react"
import { BookOpen } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { useGlossary } from "@/hooks/use-glossary"
import { highlight, termMatcher, wordsPerSection } from "../../book-canvas/GlossaryCanvas"
import { NoSectionsMessage } from "../../book-canvas/TocCanvas"
import { useKeptSections, type KeptSection } from "../../book-canvas/useKeptSections"
import type { NrStageModel } from "../model"
import { useBaseLive, useFrozen, useNrRun, WhenYouRun } from "../live"
import { NrCanvas, type NrConcept } from "../NrCanvas"
import { Ghost } from "../parts/Ghost"
import { NrCount } from "../parts/Headline"
import { Chip } from "../parts/Tags"
import { TextTile } from "../parts/Tiles"
import { FootLine, PictureTextBody, TextBody, pageImage, stageHex, useHeroPicture, RATIO, EM, TEXT_BOARD_RATIO } from "./shared"
import { useBook } from "@/hooks/use-books"
import { ReaderAside, ReaderDevice, ReaderPage, SampleTag } from "../parts/ReaderDevice"
import { sampleTerms, splitTerms } from "./readerShowcase"
import { TapWords } from "../toys/TapWords"

const ENTRIES = { concise: 2, standard: 3, comprehensive: 4 } as const

/** Glossary: a real paragraph (the user's own terms marked) → the glossary entries it can give. */
export function GlossaryNrCanvas({
  bookLabel,
  concept,
  terms,
  amount,
}: {
  bookLabel: string
  concept: NrConcept
  terms: readonly string[]
  amount: keyof typeof ENTRIES
}) {
  const { t } = useLingui()
  const hex = stageHex("glossary", "#65a30d")
  const { pages, sections, isPending } = useKeptSections(bookLabel)
  const matcher = useMemo(() => termMatcher(terms), [terms])
  const words = useMemo(() => wordsPerSection(pages, sections), [pages, sections])
  const totalWords = useMemo(() => [...words.values()].reduce((sum, count) => sum + count, 0), [words])

  const run = useNrRun("glossary")
  const pickedHero = useMemo<KeptSection | undefined>(() => {
    const withText = sections.filter((section) => section.textPreview.trim())
    if (matcher) {
      const withTerm = withText.find((section) => section.textPreview.match(matcher))
      if (withTerm) return withTerm
    }
    // No terms of the user's: a page with sample words to underline, then the longest.
    const samples = new Map(withText.map((section) => [section.key, sampleTerms(section.textPreview).length]))
    return [...withText].sort((a, b) => (samples.get(b.key) ?? 0) - (samples.get(a.key) ?? 0) || (words.get(b.key) ?? 0) - (words.get(a.key) ?? 0))[0] ?? sections[0]
  }, [sections, matcher, words])
  // Frozen while a run is shown: a refetch must not re-pick the hero or reorder the tiles.
  const hero = useFrozen(pickedHero, run.on && !!pickedHero)
  const pickedItems = useMemo(() => sections.filter((section) => section.key !== hero?.key), [sections, hero])
  const items = useFrozen(pickedItems, run.on && pickedItems.length > 0)
  const heroTerms = useMemo(() => {
    if (!matcher || !hero) return []
    const found = hero.textPreview.match(matcher) ?? []
    return [...new Set(found.map((term) => term.toLocaleLowerCase()))]
  }, [matcher, hero])
  const entryCount = ENTRIES[amount]
  const partsText = t`${plural(sections.length, { one: "# part", other: "# parts" })}`

  const glossaryQuery = useGlossary(bookLabel)
  const realEntries = run.phase === "finished" ? (glossaryQuery.data?.items ?? []).filter((item) => !item.pruned) : []
  const promise = <Trans>The AI picks hard words from <NrCount>{partsText}</NrCount>.</Trans>
  const live = useBaseLive<KeptSection>("glossary", run, {
    promise,
    sub: run.phase === "running" ? <Trans>The words show up here at the end.</Trans> : undefined,
    finishedHeadline: <Trans><NrCount>{t`${plural(realEntries.length, { one: "# word", other: "# words" })}`}</NrCount> explained.</Trans>,
    finishedLine: t`${plural(realEntries.length, { one: "# word explained", other: "# words explained" })}`,
    finishedCount: realEntries.length,
    result:
      realEntries.length > 0
        ? () => ({
            body: (
              <TextBody>
                <p className="mb-[0.9em] flex items-center gap-[0.4em] text-[1.05em] font-semibold text-foreground">
                  <BookOpen className="size-[1.1em] text-[color:var(--nr-ink)]" strokeWidth={2.2} />
                  <Trans>Glossary</Trans>
                </p>
                <ul className="flex flex-col gap-[0.9em]">
                  {realEntries.slice(0, entryCount).map((entry) => (
                    <li key={entry.id ?? entry.word} className="flex flex-col gap-[0.2em]">
                      <span dir="auto" className="font-semibold text-foreground">{entry.word}</span>
                      <span dir="auto" className="line-clamp-2 text-[0.92em] leading-snug text-foreground/80">{entry.definition}</span>
                    </li>
                  ))}
                </ul>
              </TextBody>
            ),
            foot: (
              <FootLine>
                <Trans>You can edit it</Trans>
              </FootLine>
            ),
          })
        : undefined,
  })

  // Lab `nrart` showcase: the page as readers get it, its glossary words marked and one opened. The words
  // are the run's own once it finished, else the terms you listed, else the page's longest words (a sample).
  const { data: book } = useBook(bookLabel)
  const heroPicture = useHeroPicture(bookLabel, hero?.pageId)
  const heroHasPicture = (pages.find((page) => page.pageId === hero?.pageId)?.imageCount ?? 0) > 0
  const heroText = hero?.textPreview ?? ""
  const realOnPage = realEntries.filter((entry) => splitTerms(heroText, [entry.word]).length > 1)
  const shownTerms = realOnPage.length > 0 ? realOnPage.slice(0, 3).map((entry) => entry.word) : heroTerms.length > 0 ? heroTerms.slice(0, 3) : sampleTerms(heroText)
  const sample = realOnPage.length === 0
  const opened = realOnPage[0]

  // Lab `nrart` hands-on: tap an underlined word on the real page to open its (blank) meaning card.
  const toyText = heroText.split(/\s+/).slice(0, 60).join(" ") + (heroText.split(/\s+/).length > 60 ? "…" : "")
  const toyTerms = shownTerms.filter((term) => splitTerms(toyText, [term]).length > 1)
  const toyResult =
    heroTerms.length > 0
      ? t`Readers tap a word to see its meaning. Your words are always in; the AI adds more from the whole book.`
      : t`Readers tap a word to see its meaning. These are a guess; the AI picks the hard words of the whole book.`
  const model: NrStageModel<KeptSection> = {
    toy: {
      ready: !!hero && (!heroHasPicture || heroPicture.hasPicture !== undefined),
      verb: <Trans>Tap a word</Trans>,
      label: t`Tap an underlined word`,
      restText: "",
      doneText: "",
      pageRatio: heroHasPicture ? 1.55 : 1.7,
      stage: ({ width, height, toy }) => (
        <TapWords
          width={width}
          height={height}
          toy={toy}
          text={toyText}
          terms={toyTerms}
          src={heroHasPicture && heroPicture.hasPicture !== false ? heroPicture.srcFor(Math.round(width * 0.4)) : undefined}
        />
      ),
      rest: toyTerms.length > 0 ? <Trans>Tap an underlined word to see how readers look it up.</Trans> : <Trans>The AI picks the hard words when you run.</Trans>,
      result: toyResult,
    },
    live,
    heroItem: hero,
    hex,
    status: isPending ? "loading" : sections.length === 0 ? "empty" : "ready",
    headline: promise,
    sub: t`About ${totalWords} words in all.`,
    empty: <NoSectionsMessage />,
    hero: {
      footLines: 1,
      ratios: RATIO.splitText,
      ...EM.splitText,
      before: ({ thumb }) => ({
        body: (
          <PictureTextBody picture={(pages.find((page) => page.pageId === hero?.pageId)?.imageCount ?? 0) > 0} src={hero ? pageImage(bookLabel, hero.pageId, thumb) : undefined}>
            <p dir="auto" className="text-[1.05em] leading-[1.6] whitespace-pre-line text-foreground">
              {hero ? highlight(hero.textPreview, matcher) : null}
            </p>
          </PictureTextBody>
        ),
        foot: hero && (
          <FootLine>
            <Chip>{t`p. ${hero.pageNumber}`}</Chip>
            {t`~${words.get(hero.key) ?? 0} words`}
          </FootLine>
        ),
      }),
      after: () => ({
        body: (
          <TextBody>
            <p className="mb-[0.9em] flex items-center gap-[0.4em] text-[1.05em] font-semibold text-foreground">
              <BookOpen className="size-[1.1em] text-[color:var(--nr-ink)]" strokeWidth={2.2} />
              <Trans>Glossary</Trans>
            </p>
            <ul key={amount} className="flex flex-col gap-[1em]">
              {Array.from({ length: entryCount }, (_, index) => {
                const term = heroTerms[index]
                return (
                  <li key={index} className="flex flex-col gap-[0.45em]">
                    {term ? (
                      <span dir="auto" className="font-semibold text-foreground">{term}</span>
                    ) : (
                      <Ghost widths={[[28, 22, 34, 25][index]]} className="text-[1.15em]" />
                    )}
                    <Ghost lines={2} widths={[94, [60, 72, 52, 66][index]]} gap="0.45em" />
                  </li>
                )
              })}
            </ul>
          </TextBody>
        ),
        foot: (
          <FootLine>
            <WhenYouRun run={run} />
          </FootLine>
        ),
      }),
    },
    items,
    count: isPending ? null : items.length,
    showcase: {
      kind: "reader",
      done: !sample,
      stage: ({ width, height }) => (
        <ReaderDevice
          width={width}
          height={height}
          title={book?.title || bookLabel}
          note={hero && t`Page ${hero.pageNumber} of your book, as readers will see it`}
          bar={sample ? <SampleTag>{heroTerms.length > 0 ? t`Your words` : t`Sample words`}</SampleTag> : undefined}
        >
          <ReaderPage picture={heroHasPicture && heroPicture.hasPicture !== false} src={heroPicture.srcFor(Math.round(width * 0.5))}>
            <p dir="auto" className="line-clamp-[7] text-[1.3em] leading-[1.6] whitespace-pre-line text-zinc-900">
              {splitTerms(heroText, shownTerms).map((part, index) =>
                index % 2 === 1 ? (
                  <span key={index} className="font-semibold text-[color:var(--nr-hex)] underline decoration-[color:var(--nr-hex)] decoration-dotted decoration-2 underline-offset-[0.25em]">
                    {part}
                  </span>
                ) : (
                  part
                ),
              )}
            </p>
            {shownTerms.length > 0 && (
              <div className="w-full max-w-[24em] shrink-0 rounded-[0.8em] bg-white px-[1em] py-[0.8em] shadow-[0_10px_24px_-14px_rgba(0,0,0,0.45)] ring-1 ring-zinc-200">
                <p className="flex items-center gap-[0.45em] text-[0.85em] font-semibold text-[color:var(--nr-hex)]">
                  <BookOpen aria-hidden className="size-[1.05em]" strokeWidth={2.2} />
                  <span dir="auto" className="truncate">{opened?.word ?? shownTerms[0]}</span>
                </p>
                {opened ? (
                  <p dir="auto" className="mt-[0.35em] line-clamp-3 text-[0.95em] leading-[1.45] text-zinc-700">{opened.definition}</p>
                ) : (
                  <p className="mt-[0.35em] text-[0.95em] leading-[1.45] text-zinc-500">
                    <Trans>The AI writes a short meaning when you run.</Trans>
                  </p>
                )}
              </div>
            )}
          </ReaderPage>
        </ReaderDevice>
      ),
      aside: (
        <ReaderAside title={<Trans>Readers tap a hard word to see what it means.</Trans>}>
          {heroTerms.length > 0 ? (
            <Trans>The AI keeps your words and finds more. You can edit every meaning after the run.</Trans>
          ) : (
            <Trans>The AI picks the hard words and writes a short meaning for each. You can edit them after the run.</Trans>
          )}
        </ReaderAside>
      ),
    },
    itemRatio: TEXT_BOARD_RATIO,
    tileKind: "text",
    restLabel: t`The rest of the text · ${items.length} more`,
    renderItem: (item, { where }) => (
      <TextTile
        text={highlight(item.textPreview, matcher)}
        chip={t`p. ${item.pageNumber}`}
        lines={3}
      />
    ),
  }

  return <NrCanvas model={model} concept={concept} />
}
