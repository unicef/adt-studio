import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import { api } from "@/api/client"
import { pageIdOfEntry } from "../../book-canvas/useTextBlocks"
import { useBaseLive, useFrozen, useNrRun } from "../live"
import { AudioLines, Play } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { Trace, traceTrack } from "../toys/Trace"
import { NoBuiltPagesYet } from "../../book-canvas/NoBuiltPagesYet"
import { countSentences, splitSentences } from "../../book-canvas/SpeechCanvas.helpers"
import { useKeptSections, type KeptSection } from "../../book-canvas/useKeptSections"
import type { NrStageModel } from "../model"
import { NrCanvas, type NrConcept } from "../NrCanvas"
import { NrCount } from "../parts/Headline"
import { Chip } from "../parts/Tags"
import { Band, ThumbTile } from "../parts/Tiles"
import { FootLine, PAGE_TILE_RATIO, PictureTextBody, isStorySection, pageImage, stageHex, RATIO, EM, useHeroPicture } from "./shared"
import { PlayerBar, ReaderAside, ReaderDevice, ReaderPage, SampleTag } from "../parts/ReaderDevice"
import { useBook } from "@/hooks/use-books"
import { Sparkles, Volume2 } from "lucide-react"

const SAMPLE_SENTENCES = 3

interface SpeechPage {
  key: string
  pageId: string
  pageNumber: number
  sentences: number
}

/** Bars whose heights follow the real word lengths of the sample: a waveform drawn from the book's own text. */
function Waveform({ words, max = 48, solid = false }: { words: readonly string[]; max?: number; solid?: boolean }) {
  const bars = words.slice(0, max)
  return (
    <span aria-hidden className="flex h-[2.2em] items-center gap-[0.18em]">
      {bars.map((word, index) => (
        <span
          key={index}
          className={`w-[0.22em] shrink-0 rounded-full bg-[color:var(--nr-ink)] ${solid ? "opacity-100" : "opacity-70"}`}
          style={{ height: `${Math.min(100, 25 + word.length * 9)}%` }}
        />
      ))}
    </span>
  )
}

/** A short ribbon whose length follows a page's sentence count. */
function Ribbon({ sentences }: { sentences: number }) {
  return (
    <span aria-hidden className="flex h-[0.9em] min-w-0 items-center gap-[0.15em] overflow-hidden">
      {Array.from({ length: Math.min(24, sentences * 4) }, (_, index) => (
        <span key={index} className="w-[0.16em] shrink-0 rounded-full bg-[color:var(--nr-ink)] opacity-70" style={{ height: `${[60, 100, 40, 80][index % 4]}%` }} />
      ))}
    </span>
  )
}

/** Read aloud: the book's first sentences → the same sentences highlighted as they are read. */
export function SpeechNrCanvas({
  bookLabel,
  concept,
  wordHighlighting,
  waitingForLanguages,
}: {
  bookLabel: string
  concept: NrConcept
  wordHighlighting: boolean
  waitingForLanguages: boolean
}) {
  const { t } = useLingui()
  const hex = stageHex("speech", "#e11d48")
  const { pages, sections, pageCount, isPending } = useKeptSections(bookLabel)

  const run = useNrRun("speech")
  // Live clip list while recording (the server serves an in-flight snapshot); refetched every 2 s.
  const tts = useQuery({ queryKey: ["books", bookLabel, "tts"], queryFn: () => api.getTTS(bookLabel), enabled: !!bookLabel, refetchInterval: run.active ? 2000 : false })
  const pickedSample = useMemo(() => {
    const story = sections.filter(isStorySection)
    for (const section of story.length > 0 ? story : sections) {
      const sentences = splitSentences(section.textPreview)
      if (sentences.length === 0) continue
      const whole = sentences.filter((sentence) => /[.!?…]["”’')\]]*$/.test(sentence))
      return { sample: (whole.length > 0 ? whole : sentences).slice(0, SAMPLE_SENTENCES), heroSection: section as KeptSection | undefined }
    }
    return { sample: [] as string[], heroSection: undefined }
  }, [sections])
  // Frozen while a run is shown: a refetch must not re-pick the sample or reorder the tiles.
  const { sample, heroSection } = useFrozen(pickedSample, run.on && !!pickedSample.heroSection)

  const pickedItems = useMemo<SpeechPage[]>(() => {
    const byPage = new Map<string, SpeechPage>()
    for (const section of sections) {
      if (section.pageId === heroSection?.pageId) continue
      const page = byPage.get(section.pageId) ?? { key: section.pageId, pageId: section.pageId, pageNumber: section.pageNumber, sentences: 0 }
      page.sentences += countSentences(section.textPreview)
      byPage.set(section.pageId, page)
    }
    return [...byPage.values()]
  }, [sections, heroSection])
  const items = useFrozen(pickedItems, run.on && pickedItems.length > 0)
  const recordedPages = useMemo(() => {
    const ids = new Set<string>()
    for (const language of Object.values(tts.data?.languages ?? {})) for (const entry of language.entries) {
      const pageId = pageIdOfEntry(entry.textId)
      if (pageId) ids.add(pageId)
    }
    return ids
  }, [tts.data])

  const heroHasPicture = (pages.find((page) => page.pageId === heroSection?.pageId)?.imageCount ?? 0) > 0
  const heroPicture = useHeroPicture(bookLabel, heroSection?.pageId)
  const { data: book } = useBook(bookLabel)
  const [first = "", ...rest] = sample
  const firstWords = first.split(" ")
  const allWords = sample.join(" ").split(/\s+/).filter(Boolean)
  const mark = "rounded-[0.2em] bg-[color:color-mix(in_oklab,var(--nr-hex)_22%,transparent)] px-[0.1em] text-foreground"

  const clipCount = Object.values(tts.data?.languages ?? {}).reduce((sum, language) => sum + language.entries.length, 0)
  const promise = <Trans><NrCount><Plural value={pageCount} one="# page" other="# pages" /></NrCount> <Plural value={pageCount} one="will be read aloud." other="will be read aloud." /></Trans>
  const heroRecorded = !!heroSection && recordedPages.has(heroSection.pageId)
  const live = useBaseLive<SpeechPage>("speech", run, {
    promise,
    sub:
      run.phase === "running" && run.progress ? (
        <Trans>Step {run.progress.stepIndex} of {run.progress.stepCount}. Each clip is ready to play as soon as it is recorded.</Trans>
      ) : undefined,
    finishedHeadline: <Trans><NrCount>{t`${plural(clipCount, { one: "# clip", other: "# clips" })}`}</NrCount> recorded.</Trans>,
    finishedLine: t`${plural(clipCount, { one: "# clip recorded", other: "# clips recorded" })}`,
    finishedCount: clipCount,
    itemDone: (item) => recordedPages.has(item.pageId),
    result: heroRecorded
      ? ({ thumb }) => ({
          body: (
            <PictureTextBody picture={heroHasPicture} src={heroSection ? pageImage(bookLabel, heroSection.pageId, thumb) : undefined}>
              <p dir="auto" className="text-[1.1em] leading-[1.6] text-foreground">
                {sample.join(" ")}
              </p>
              <span className="mt-[0.6em] flex items-center gap-[0.6em]">
                <span className="nr-pill grid size-[2.2em] shrink-0 place-items-center rounded-full">
                  <Play className="size-[1em]" strokeWidth={2.2} />
                </span>
                <Waveform words={allWords} solid />
              </span>
            </PictureTextBody>
          ),
          foot: (
            <FootLine className="text-[color:var(--nr-ink)]">
              <AudioLines className="size-[1em] shrink-0" strokeWidth={2.2} />
              <Trans>Recorded · play it in the results</Trans>
            </FootLine>
          ),
        })
      : undefined,
  })

  // Lab `nrart` hands-on: drag along the sound line and the page's real sentences light up as read.
  const toyPicture = heroHasPicture && heroPicture.hasPicture !== false
  const toyResult = wordHighlighting
    ? t`Readers hear the page while each word lights up. ${plural(pageCount, { one: "# page", other: "# pages" })} will be read aloud.`
    : t`Readers hear the page while each sentence lights up. ${plural(pageCount, { one: "# page", other: "# pages" })} will be read aloud.`
  const model: NrStageModel<SpeechPage> = {
    toy: {
      ready: !!heroSection && (!heroHasPicture || heroPicture.hasPicture !== undefined),
      verb: <Trans>Trace</Trans>,
      label: t`Trace the first sentences of page ${heroSection?.pageNumber ?? 1} as they are read`,
      restText: t`Not playing`,
      doneText: t`Read to the end`,
      pageRatio: toyPicture ? 1.55 : 1.7,
      track: (width, height) => traceTrack(width, height, toyPicture),
      stage: ({ width, height, toy }) => (
        <Trace
          width={width}
          height={height}
          amount={toy.amount}
          src={toyPicture ? heroPicture.srcFor(Math.round(width * 0.4)) : undefined}
          sentences={sample}
          perWord={wordHighlighting}
        />
      ),
      rest: <Trans>Drag the dot along the line to follow page {heroSection?.pageNumber} as it is read.</Trans>,
      result: toyResult,
    },
    live,
    heroItem: heroSection ? { key: heroSection.pageId, pageId: heroSection.pageId, pageNumber: heroSection.pageNumber, sentences: sample.length } : undefined,
    hex,
    status: isPending ? "loading" : sections.length === 0 ? "empty" : "ready",
    headline: promise,
    sub: waitingForLanguages ? (
      <Trans>Runs after Languages.</Trans>
    ) : wordHighlighting ? (
      <Trans>Each word lights up as it is read.</Trans>
    ) : (
      <Trans>Each sentence lights up as it is read.</Trans>
    ),
    empty: <NoBuiltPagesYet />,
    hero: {
      footLines: 1,
      ratios: RATIO.splitText,
      ...EM.splitText,
      before: ({ thumb }) => ({
        body: (
          <PictureTextBody picture={heroHasPicture} src={heroSection ? pageImage(bookLabel, heroSection.pageId, thumb) : undefined}>
            <p dir="auto" className="text-[1.1em] leading-[1.6] text-foreground">
              {sample.join(" ")}
            </p>
          </PictureTextBody>
        ),
        foot: heroSection && (
          <FootLine>
            <Chip>{t`p. ${heroSection.pageNumber}`}</Chip>
          </FootLine>
        ),
      }),
      after: ({ thumb }) => ({
        body: (
          <PictureTextBody picture={heroHasPicture} src={heroSection ? pageImage(bookLabel, heroSection.pageId, thumb) : undefined}>
            <p key={wordHighlighting ? "word" : "sentence"} dir="auto" className="text-[1.1em] leading-[1.6] text-foreground">
              {wordHighlighting ? (
                firstWords.map((word, index) => (
                  <span key={index}>
                    {index > 0 && " "}
                    {index === Math.min(1, firstWords.length - 1) ? <mark className={mark}>{word}</mark> : word}
                  </span>
                ))
              ) : (
                <mark className={`${mark} [box-decoration-break:clone]`}>{first}</mark>
              )}
              {rest.map((sentence, index) => (
                <span key={index}> {sentence}</span>
              ))}
            </p>
            <span className="mt-[0.6em] flex items-center gap-[0.6em]">
              <span className="grid size-[2.2em] shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                <Play className="size-[1em]" strokeWidth={2.2} />
              </span>
              <Waveform words={allWords} />
            </span>
          </PictureTextBody>
        ),
        foot: (
          <FootLine>
            <AudioLines className="size-[1em] shrink-0 text-[color:var(--nr-ink)]" strokeWidth={2.2} />
            {run.on && run.phase === "running" ? <Trans>Not recorded yet</Trans> : <Trans>Recorded when you run</Trans>}
          </FootLine>
        ),
      }),
    },
    items,
    count: isPending ? null : items.length,
    showcase: {
      kind: "reader",
      stage: ({ width, height, done }) => (
        <ReaderDevice
          width={width}
          height={height}
          title={book?.title || bookLabel}
          note={heroSection && t`Page ${heroSection.pageNumber} of your book, as readers will hear it`}
          bar={
            <span aria-hidden className="grid size-[2em] place-items-center rounded-[0.6em] bg-[color:color-mix(in_oklab,var(--nr-hex)_14%,white)] text-[color:var(--nr-hex)]">
              <Volume2 className="size-[1.1em]" strokeWidth={2.2} />
            </span>
          }
          foot={
            <PlayerBar
              tag={
                !done && (
                  <SampleTag>
                    <Sparkles aria-hidden className="size-[1em]" strokeWidth={2.2} />
                    <Trans>Sample voice</Trans>
                  </SampleTag>
                )
              }
            />
          }
        >
          <ReaderPage picture={heroHasPicture && heroPicture.hasPicture !== false} src={heroPicture.srcFor(Math.round(width * 0.5))}>
            <p key={wordHighlighting ? "word" : "sentence"} dir="auto" className="text-[1.45em] leading-[1.55] text-zinc-900">
              {wordHighlighting ? (
                <>
                  <mark className="rounded-[0.2em] bg-[color:color-mix(in_oklab,var(--nr-hex)_16%,white)] text-zinc-900 [box-decoration-break:clone]">
                    {firstWords.map((word, index) => (
                      <span key={index}>
                        {index > 0 && " "}
                        {index === Math.min(1, firstWords.length - 1) ? <span className="rounded-[0.2em] bg-[color:var(--nr-hex)] px-[0.1em] text-white">{word}</span> : word}
                      </span>
                    ))}
                  </mark>
                </>
              ) : (
                <mark className="rounded-[0.2em] bg-[color:color-mix(in_oklab,var(--nr-hex)_22%,white)] text-zinc-900 [box-decoration-break:clone]">{first}</mark>
              )}
              {rest.map((sentence, index) => (
                <span key={index}> {sentence}</span>
              ))}
            </p>
          </ReaderPage>
        </ReaderDevice>
      ),
      aside: (
        <ReaderAside title={wordHighlighting ? <Trans>Readers listen while each word lights up.</Trans> : <Trans>Readers listen while each sentence lights up.</Trans>}>
          {waitingForLanguages ? (
            <Trans>Runs after Languages, in every language you picked.</Trans>
          ) : (
            <Trans>You can play every clip and record it again after the run.</Trans>
          )}
        </ReaderAside>
      ),
    },
    itemRatio: PAGE_TILE_RATIO,
    tileKind: "page",
    restLabel: t`The other ${plural(items.length, { one: "# page", other: "# pages" })}`,
    renderItem: (item, { where, thumb }) => (
      <ThumbTile
        src={pageImage(bookLabel, item.pageId, thumb)}
        chip={t`p. ${item.pageNumber}`}
        dim={waitingForLanguages}
        band={
          where === "strip" ? undefined : (
            <Band>
              <AudioLines className="size-[1em] shrink-0" strokeWidth={2.2} />
              <Ribbon sentences={item.sentences} />
            </Band>
          )
        }
      />
    ),
  }

  return <NrCanvas model={model} concept={concept} />
}
