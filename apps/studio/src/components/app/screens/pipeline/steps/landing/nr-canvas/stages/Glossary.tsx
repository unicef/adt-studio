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
import { Band, TextTile } from "../parts/Tiles"
import { FootLine, PictureTextBody, TextBody, pageImage, stageHex, RATIO, EM, TEXT_BOARD_RATIO } from "./shared"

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
    return [...withText].sort((a, b) => (words.get(b.key) ?? 0) - (words.get(a.key) ?? 0))[0] ?? sections[0]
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

  const model: NrStageModel<KeptSection> = {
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
    itemRatio: TEXT_BOARD_RATIO,
    tileKind: "text",
    restLabel: t`The rest of the text · ${items.length} more`,
    renderItem: (item, { where }) => (
      <TextTile
        text={highlight(item.textPreview, matcher)}
        chip={t`p. ${item.pageNumber}`}
        lines={where === "fill" ? 2 : where === "map" ? 4 : 3}
        band={
          where === "map" ? (
            <Band>
              <BookOpen className="size-[1.1em] shrink-0" strokeWidth={2.2} />
              <Ghost widths={[50]} />
            </Band>
          ) : undefined
        }
      />
    ),
  }

  return <NrCanvas model={model} concept={concept} />
}
