import { useMemo } from "react"
import { AudioLines } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { STAGES } from "@/components/pipeline/stage-config"
import { cn } from "@/lib/utils"
import { BuiltPagesWall, TileBadge } from "./BuiltPagesWall"
import { LANDING_TILE, LandingCanvasFrame } from "./LandingCanvasFrame"
import { NoBuiltPagesYet } from "./NoBuiltPagesYet"
import { NON_STORY_TYPES, countSentences, splitSentences } from "./SpeechCanvas.helpers"
import { useKeptSections, type KeptSection } from "./useKeptSections"

const FALLBACK_HEX = "#e11d48"
const SAMPLE_SENTENCES = 3

/** The book's first sentences, highlighted the way the reader will: the active sentence, or one word in it. */
function ReadAloudSample({ sentences, wordHighlighting, hex }: { sentences: string[]; wordHighlighting: boolean; hex: string }) {
  const [first, ...rest] = sentences
  const words = first.split(" ")
  const activeWord = words.length > 1 ? 1 : 0
  const mark = { backgroundColor: `${hex}33` }

  return (
    <div className={cn(LANDING_TILE, "mb-6 flex flex-col gap-2 px-5 py-4")}>
      <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-muted-foreground">
        <AudioLines className="size-3.5" strokeWidth={2.2} style={{ color: hex }} />
        <Trans>Read aloud sample</Trans>
      </span>
      <p className="text-[15px] leading-relaxed text-foreground">
        {wordHighlighting ? (
          <span>
            {words.map((word, index) => (
              <span key={index}>
                {index > 0 && " "}
                {index === activeWord ? (
                  <mark className="rounded-sm px-0.5 text-foreground" style={mark}>
                    {word}
                  </mark>
                ) : (
                  word
                )}
              </span>
            ))}
          </span>
        ) : (
          <mark className="rounded-sm px-0.5 text-foreground [box-decoration-break:clone]" style={mark}>
            {first}
          </mark>
        )}
        {rest.map((sentence, index) => (
          <span key={index}> {sentence}</span>
        ))}
      </p>
    </div>
  )
}

/**
 * Read aloud not-run canvas: a sample of the book's real first sentences with the chosen highlight, then
 * the built pages that will be narrated, each with a rough sentence count.
 */
export function SpeechCanvas({
  bookLabel,
  wordHighlighting,
  waitingForLanguages,
}: {
  bookLabel: string
  wordHighlighting: boolean
  /** Languages hasn't run yet; Read aloud speaks the text it prepares. */
  waitingForLanguages: boolean
}) {
  const { t } = useLingui()
  const hex = STAGES.find((stage) => stage.slug === "speech")?.hex ?? FALLBACK_HEX
  const { sections, sectionCount, pageCount, isPending } = useKeptSections(bookLabel)

  const sample = useMemo(() => {
    const story = sections.filter((section) => !NON_STORY_TYPES.has(section.sectionType))
    for (const section of story.length > 0 ? story : sections) {
      const sentences = splitSentences(section.textPreview)
      if (sentences.length === 0) continue
      // Prefer whole sentences; the preview text may stop mid-sentence.
      const whole = sentences.filter((sentence) => /[.!?…]["”’')\]]*$/.test(sentence))
      return (whole.length > 0 ? whole : sentences).slice(0, SAMPLE_SENTENCES)
    }
    return []
  }, [sections])

  const empty = !isPending && sectionCount === 0
  const badge = (section: KeptSection) => {
    const count = countSentences(section.textPreview)
    return (
      <TileBadge icon={AudioLines} hex={hex}>
        {t`~${plural(count, { one: "# sentence", other: "# sentences" })}`}
      </TileBadge>
    )
  }

  return (
    <LandingCanvasFrame
      summary={empty ? undefined : t`${plural(pageCount, { one: "# page will be read aloud", other: "# pages will be read aloud" })}`}
      note={!empty && waitingForLanguages ? t`Runs after Languages.` : undefined}
    >
      {empty ? (
        <NoBuiltPagesYet />
      ) : (
        <>
          {sample.length > 0 && <ReadAloudSample sentences={sample} wordHighlighting={wordHighlighting} hex={hex} />}
          <BuiltPagesWall
            bookLabel={bookLabel}
            sections={sections}
            renderBadge={badge}
            isDimmed={waitingForLanguages ? () => true : undefined}
          />
        </>
      )}
    </LandingCanvasFrame>
  )
}
