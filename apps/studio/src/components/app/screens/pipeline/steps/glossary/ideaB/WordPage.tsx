import { useMemo } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { BuiltPage, type FrameTone } from "../../shared/bookpage/BuiltPage"
import { PageHead } from "../../shared/bookpage/PageHead"
import { WordPageSkeleton } from "./GlossaryBLayout"
import { formsPattern, type WordFound } from "./wordSentences"

/** The page the word is on, with a frame around the word and arrows to its other places. */
export function WordPage({
  label,
  pages,
  forms,
  found,
  place: at,
  onPlace,
  loading,
}: {
  label: string
  pages: readonly PipelinePage[]
  forms: readonly string[]
  found: WordFound
  place: number
  onPlace: (place: number) => void
  loading: boolean
}) {
  const { t } = useLingui()
  const { places } = found
  const place = places.at(at) ?? null
  const page = pages.find((candidate) => candidate.pageId === place?.pageId) ?? null
  const onPage = useMemo(() => {
    const first = new Map<string, number>()
    places.forEach((candidate, index) => {
      if (candidate.pageId === place?.pageId && !first.has(candidate.textId)) first.set(candidate.textId, index)
    })
    return first
  }, [places, place?.pageId])
  const ids = useMemo(() => [...onPage.keys()], [onPage])
  const textId = place?.textId ?? null
  const matchIndex = place?.index ?? 0
  const word = useMemo(() => {
    const pattern = formsPattern(forms)
    return pattern && textId ? { id: textId, pattern, index: matchIndex } : null
  }, [forms, textId, matchIndex])
  const tones = useMemo(() => new Map<string, FrameTone>(textId ? [[textId, "selected"]] : []), [textId])
  // The pages the arrows go to next.
  const neighbours = useMemo(
    () => [places[at - 1], places[at + 1]].flatMap((near) => (near && near.pageId !== place?.pageId ? [near.pageId] : [])),
    [places, at, place?.pageId],
  )
  if (loading) return <WordPageSkeleton />
  if (!place || !page)
    return (
      <div className="mx-2 mt-10 mb-3 flex min-h-40 shrink items-center justify-center rounded-lg border border-dashed px-8 text-center text-[13.5px] text-balance text-muted-foreground">
        <Trans>This word isn't in the book's text, so there is no page to show.</Trans>
      </div>
    )
  const several = places.length > 1
  return (
    <>
      <PageHead
        title={t`Page ${place.pageNumber}`}
        sub={[several ? t`Place ${at + 1} of ${places.length}` : t`The only place`, ...(place.inPicture ? [t`in the picture's description`] : [])].join(" · ")}
        previous={several ? { label: t`Previous place`, go: at > 0 ? () => onPlace(at - 1) : undefined } : undefined}
        next={several ? { label: t`Next place`, go: at < places.length - 1 ? () => onPlace(at + 1) : undefined } : undefined}
      />
      <BuiltPage
        label={label}
        page={page}
        ids={ids}
        tones={tones}
        selectedId={textId}
        word={word}
        onPick={(id) => {
          if (id !== textId) onPlace(onPage.get(id) ?? at)
        }}
        neighbours={neighbours}
      />
    </>
  )
}
