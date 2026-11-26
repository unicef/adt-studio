import { useMemo } from "react"
import { useLingui } from "@lingui/react/macro"
import { i18n as linguiI18n } from "@lingui/core"
import type { GlossaryItem } from "@/api/client"
import { useActiveConfig } from "@/hooks/use-debug"
import { useBook } from "@/hooks/use-books"
import { normalizeLocale } from "@/lib/languages"
import { normalizeDefaultRenderStrategy } from "@/lib/render-strategy"
import { LAYOUTS } from "@/components/pipeline/stages/storyboard/components/RenderStrategyVisual"
import type { RunStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { FillInContext } from "./FillIn"
import { CaptionsNrCanvas } from "./stages/Captions"
import { ExtractNrCanvas } from "./stages/Extract"
import { SectioningNrCanvas } from "./stages/Sectioning"
import { useSourcePdfInfo } from "@/hooks/use-source-pdf-info"
import { EasyReadNrCanvas } from "./stages/EasyRead"
import { GlossaryNrCanvas } from "./stages/Glossary"
import { LanguageNrCanvas } from "./stages/Language"
import { QuizzesNrCanvas } from "./stages/Quizzes"
import { SpeechNrCanvas } from "./stages/Speech"
import { StoryboardNrCanvas } from "./stages/Storyboard"
import { TocNrCanvas } from "./stages/Toc"
import { ValidationNrCanvas } from "./stages/Validation"

type Merged = Record<string, unknown>

function Stage({ label, slug, merged, activity }: { label: string; slug: string; merged: Merged; activity?: RunStageActivity | null }) {
  const { t } = useLingui()
  const { data: book } = useBook(label)
  switch (slug) {
    case "captions": {
      const grade = merged.image_captioning_grade_level === "early" || merged.image_captioning_grade_level === "advanced" ? merged.image_captioning_grade_level : "middle"
      const gradeLabel = grade === "early" ? t`Early` : grade === "advanced" ? t`Advanced` : t`Middle`
      return <CaptionsNrCanvas bookLabel={label} concept="fill" gradeLevel={grade} gradeLabel={gradeLabel} />
    }
    case "quizzes": {
      const every = Number((merged.quiz_generation as Merged | undefined)?.pages_per_quiz)
      return <QuizzesNrCanvas bookLabel={label} concept="fill" pagesPerQuiz={Number.isInteger(every) && every > 0 ? every : 3} mode="frequency" />
    }
    case "glossary": {
      const amount = merged.glossary_amount === "concise" || merged.glossary_amount === "comprehensive" ? merged.glossary_amount : "standard"
      const seeds = Array.isArray(merged.glossary_seed_terms) ? (merged.glossary_seed_terms as GlossaryItem[]) : []
      return <GlossaryNrCanvas bookLabel={label} concept="fill" amount={amount} terms={seeds.flatMap((term) => [term.word, ...(term.variations ?? [])])} />
    }
    case "toc":
      return <TocNrCanvas bookLabel={label} concept="fill" dynamic={merged.toc_mode === "dynamic"} />
    case "easy-read":
      return <EasyReadNrCanvas bookLabel={label} concept="fill" />
    case "translate": {
      const base = normalizeLocale(
        (typeof merged.editing_language === "string" ? merged.editing_language : null) ?? book?.languageCode ?? book?.metadata?.language_code ?? "en",
      )
      const targets = (Array.isArray(merged.output_languages) ? (merged.output_languages as string[]) : []).map((code) => normalizeLocale(code)).filter((code) => code !== base)
      return <LanguageNrCanvas bookLabel={label} concept="fill" targets={targets} sourceLanguage={base} />
    }
    case "speech":
      return <SpeechNrCanvas bookLabel={label} concept="fill" wordHighlighting={false} waitingForLanguages={false} />
    case "storyboard": {
      const id = normalizeDefaultRenderStrategy(typeof merged.default_render_strategy === "string" ? merged.default_render_strategy : "", {})
      const layout = LAYOUTS.find((entry) => entry.id === id)
      return (
        <StoryboardNrCanvas
          bookLabel={label}
          concept="fill"
          strategyName={layout ? linguiI18n._(layout.label) : t`the default layout`}
          layout={layout}
          fallback={null}
        />
      )
    }
    case "validation":
      return <ValidationNrCanvas bookLabel={label} concept="fill" runActivity={activity} />
    case "extract":
      return <ExtractFill label={label} merged={merged} />
    case "sectioning": {
      const sectioning = merged.page_sectioning as Merged | undefined
      return <SectioningNrCanvas bookLabel={label} concept="fill" mode={sectioning?.mode === "page" ? "page" : "dynamic"} fallback={null} />
    }
    default:
      return null
  }
}

/** Extract's board: the page range and spread mode it runs with, and the PDF's page count. */
function ExtractFill({ label, merged }: { label: string; merged: Merged }) {
  const { data: pdf } = useSourcePdfInfo(label)
  const total = pdf?.pageCount ?? 0
  const start = merged.start_page != null ? Number(merged.start_page) : 1
  const end = merged.end_page != null ? Number(merged.end_page) : Math.max(start, total || 1)
  return <ExtractNrCanvas bookLabel={label} concept="fill" range={[start, end]} spread={merged.spread_mode === true} totalPages={total} />
}

/** Whether a stage has a Fill-in board (every stage that runs; Sign language uploads videos instead). */
export function hasFillIn(slug: string): boolean {
  return ["extract", "sectioning", "captions", "quizzes", "glossary", "toc", "easy-read", "translate", "speech", "storyboard", "validation"].includes(slug)
}

/** Lab `runview` b: the stage's Fill-in board, with the settings it runs with. */
export function FillInStage({ label, slug, activity, endedDone }: { label: string; slug: string; activity?: RunStageActivity | null; endedDone?: boolean }) {
  const { data } = useActiveConfig(label)
  const merged = useMemo(() => (data?.merged ?? {}) as Merged, [data])
  const value = useMemo(() => ({ label, slug, activity, endedDone }), [label, slug, activity, endedDone])
  return (
    <FillInContext.Provider value={value}>
      <div className="relative h-full min-h-[480px] w-full">
        <Stage label={label} slug={slug} merged={merged} activity={activity} />
      </div>
    </FillInContext.Provider>
  )
}
