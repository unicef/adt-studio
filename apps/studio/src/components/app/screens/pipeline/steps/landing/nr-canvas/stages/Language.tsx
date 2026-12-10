import { useMemo } from "react"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { useKeptSections, type KeptSection } from "../../book-canvas/useKeptSections"
import { useTextBlocks } from "../../book-canvas/useTextBlocks"
import { splitSentences } from "../../book-canvas/SpeechCanvas.helpers"
import { EmptyText } from "../../book-canvas/TextBlocksCanvas"
import type { NrStageModel } from "../model"
import { useBaseLive, useFrozen, useNrRun } from "../live"
import { NrCanvas, type NrConcept } from "../NrCanvas"
import { Ghost } from "../parts/Ghost"
import { NrCount } from "../parts/Headline"
import { Chip, NowTag } from "../parts/Tags"
import { TextTile } from "../parts/Tiles"
import { pageImage, stageHex, RATIO, EM, TEXT_BOARD_RATIO, PictureTextBody, FootLine, isStorySection, useHeroPicture } from "./shared"
import { Globe } from "lucide-react"
import { useBook } from "@/hooks/use-books"
import { ReaderAside, ReaderButton, ReaderDevice, ReaderMenu, ReaderPage } from "../parts/ReaderDevice"

/** A language's own name ("Português", "Français"), with no dependency: `Intl.DisplayNames`. */
export function nativeName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1)
  } catch {
    return code
  }
}

function LanguagePill({ children, active = false, dashed = false }: { children: string; active?: boolean; dashed?: boolean }) {
  return (
    <span
      className={cn(
        "shrink-0 truncate rounded-full px-[0.6em] py-[0.1em] text-[0.85em] font-semibold",
        active ? "nr-pill" : dashed ? "nr-dashed text-[color:var(--nr-ink)]" : "bg-foreground/8 text-muted-foreground ring-1 ring-border",
      )}
    >
      {children}
    </span>
  )
}

/** Languages: a real sentence beside its picture → the same page with a pill per language and its (future) text. */
export function LanguageNrCanvas({
  bookLabel,
  concept,
  targets,
  sourceLanguage,
}: {
  bookLabel: string
  concept: NrConcept
  targets: readonly string[]
  sourceLanguage: string
}) {
  const { t } = useLingui()
  const hex = stageHex("translate", "#db2777")
  const data = useTextBlocks(bookLabel)
  const kept = useKeptSections(bookLabel)

  const run = useNrRun("translate")
  // F27: the hero and the board come from the kept sections (the pages summary, known first); the text
  // catalog only gives the headline count, inside a box that is already there.
  const pickedHero = useMemo<KeptSection | undefined>(() => {
    const withPictures = new Set(kept.pages.filter((page) => (page.keptImageCount ?? page.imageCount) > 0).map((page) => page.pageId))
    const withText = kept.sections.filter((section) => section.textPreview.trim())
    return withText.find((section) => isStorySection(section) && withPictures.has(section.pageId)) ?? withText.find(isStorySection) ?? withText[0]
  }, [kept.pages, kept.sections])
  // Frozen while a run is shown: a refetch must not re-pick the hero or reorder the tiles.
  const hero = useFrozen(pickedHero, run.on && !!pickedHero)
  // Story text first, so the board opens on real sentences rather than cover credits; the count is unchanged.
  const pickedItems = useMemo(() => {
    const rest = kept.sections.filter((section) => section.key !== hero?.key)
    return [...rest.filter(isStorySection), ...rest.filter((section) => !isStorySection(section))]
  }, [kept.sections, hero])
  const items = useFrozen(pickedItems, run.on && pickedItems.length > 0)
  const heroText = splitSentences(hero?.textPreview ?? "")[0] ?? hero?.textPreview ?? ""
  const heroHasPicture = (kept.pages.find((page) => page.pageId === hero?.pageId)?.imageCount ?? 0) > 0

  const source = nativeName(sourceLanguage)
  const names = targets.map(nativeName)
  const languages = new Intl.ListFormat(undefined, { type: "conjunction" }).format(names)
  const codes = targets.map((code) => code.split("-")[0].toUpperCase()).join(" ")
  const countText = data.total

  const promise = (
      targets.length > 0 ? (
        <Trans><NrCount><Plural value={countText} one="# piece of text" other="# pieces of text" /></NrCount> <Plural value={countText} one={`goes into ${languages}.`} other={`go into ${languages}.`} /></Trans>
      ) : (
        <Trans><NrCount><Plural value={countText} one="# piece of text" other="# pieces of text" /></NrCount> <Plural value={countText} one="can go into other languages." other="can go into other languages." /></Trans>
      )
  )
  const live = useBaseLive<KeptSection>("translate", run, {
    promise,
    sub: run.phase === "running" ? <Trans>Each language shows up here when it is saved.</Trans> : undefined,
    finishedHeadline: names.length > 0 ? <Trans>Translated into <NrCount>{languages}</NrCount>.</Trans> : <Trans>Translation finished.</Trans>,
    finishedLine: names.length > 0 ? t`Translated into ${languages}` : t`Translation finished`,
    finishedCount: names.length,
  })

  // Lab `nrart` showcase: the page on a tablet with the reader's language menu open.
  const { data: book } = useBook(bookLabel)
  const heroPicture = useHeroPicture(bookLabel, hero?.pageId)
  const finished = run.phase === "finished"

  const model: NrStageModel<KeptSection> = {
    live,
    heroItem: hero,
    hex,
    status: kept.isPending || data.isPending ? "loading" : data.total === 0 ? "empty" : "ready",
    headline: promise,
    sub: <Trans>Readers switch language on every page.</Trans>,
    empty: <EmptyText />,
    hero: {
      footLines: 1,
      ratios: RATIO.splitText,
      ...EM.splitText,
      nowTag: <NowTag>{source}</NowTag>,
      before: ({ thumb }) => ({
        body: (
          <PictureTextBody picture={heroHasPicture} src={hero ? pageImage(bookLabel, hero.pageId, thumb) : undefined}>
            <p dir="auto" className="line-clamp-5 text-[1.05em] leading-[1.55] text-foreground">
              {heroText}
            </p>
          </PictureTextBody>
        ),
        foot: hero && (
          <p className="flex">
            <Chip>{t`p. ${hero.pageNumber}`}</Chip>
          </p>
        ),
      }),
      after: ({ thumb }) => ({
        body: (
          <PictureTextBody picture={heroHasPicture} src={hero ? pageImage(bookLabel, hero.pageId, thumb) : undefined}>
            <p className="mb-[0.8em] flex min-w-0 flex-wrap items-center gap-[0.35em] overflow-hidden">
              {names.length > 0 ? (
                <>
                  {names.map((name, index) => (
                    <LanguagePill key={name} active={index === 0}>
                      {name}
                    </LanguagePill>
                  ))}
                  <LanguagePill>{source}</LanguagePill>
                </>
              ) : (
                <LanguagePill dashed>{t`Pick a language`}</LanguagePill>
              )}
            </p>
            <Ghost key={codes} lines={3} widths={[100, 92, 66]} gap="0.6em" className="py-[0.2em]" />
          </PictureTextBody>
        ),
        foot: (
          <FootLine>
            <Trans>Readers switch language on every page.</Trans>
          </FootLine>
        ),
      }),
    },
    items,
    count: kept.isPending ? null : items.length,
    showcase: {
      kind: "reader",
      stage: ({ width, height }) => (
        <ReaderDevice
          width={width}
          height={height}
          title={book?.title || bookLabel}
          note={hero && t`Page ${hero.pageNumber} of your book, as readers will see it`}
          bar={<ReaderButton icon={<Globe />} label={source} open />}
        >
          <ReaderMenu
            rows={[
              { key: sourceLanguage, label: source, current: true },
              ...(targets.length > 0 ? targets.map((code) => ({ key: code, label: nativeName(code) })) : [{ key: "pick", label: t`Pick languages on the left`, dashed: true }]),
            ]}
            foot={targets.length > 0 && !finished ? <Trans>Added when you run.</Trans> : undefined}
          />
          <ReaderPage picture={heroHasPicture && heroPicture.hasPicture !== false} src={heroPicture.srcFor(Math.round(width * 0.5))}>
            <p dir="auto" className="line-clamp-[8] text-[1.3em] leading-[1.55] text-zinc-900">
              {hero?.textPreview}
            </p>
          </ReaderPage>
        </ReaderDevice>
      ),
      aside: (
        <ReaderAside title={<Trans>Readers pick their language at the top of every page.</Trans>}>
          {targets.length > 0 ? (
            <Trans>The text goes into {languages}. You check each translation after the run.</Trans>
          ) : (
            <Trans>Pick the languages on the left.</Trans>
          )}
        </ReaderAside>
      ),
    },
    itemRatio: TEXT_BOARD_RATIO,
    tileKind: "text",
    restLabel: t`The rest of the text · ${items.length} more`,
    renderItem: (item, { where }) => (
      <TextTile
        text={item.textPreview}
        chip={t`p. ${item.pageNumber}`}
        lines={3}
        mark={codes ? <Chip dashed>{codes}</Chip> : undefined}
      />
    ),
  }

  return <NrCanvas model={model} concept={concept} />
}
