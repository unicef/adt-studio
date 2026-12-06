import type { CSSProperties } from "react"
import { useLingui } from "@lingui/react/macro"
import type { SetupRecommendation } from "@adt/types"
import { SETTING_VALUE } from "../../engine/words"
import { LookChoices, type LookOption } from "../shared/PreviewChoices"
import { lookOf } from "../shared/screens/look"
import type { Answers } from "../shared/useAnswers"
import { CompactOptionsContext } from "../shared/optionsLayout"
import { QUESTION_STACKED } from "./SurePick"
import { Illustration } from "../../../core/Illustration"
import { DynamicModeDiagram, PageModeDiagram } from "@/components/pipeline/stages/sectioning/components/SectioningModeVisual"

/** The Sectioning stage's own drawings of the two modes, in the add-book blue. */
const MODE_ART = { dynamic: DynamicModeDiagram, page: PageModeDiagram } as const
const ART_STYLE = { "--accent-color": "#2B7FFF" } as CSSProperties

const MODES = ["dynamic", "page"] as const

/**
 * School books on Activities: whether each page is split into parts (reading and tasks, so a
 * page's exercises can become activities on their own) or kept whole (one part per page; an
 * exercise becomes an activity only when its page is one). The engine's pick comes first and is
 * marked; another pick is a hand change (`chat.override`), cleared when the kind of book changes.
 */
export function SectioningPick({ rec, chat, file }: { rec: SetupRecommendation; chat: Answers; file: File | null | undefined }) {
  const { i18n, t } = useLingui()
  const derived = chat.derived!
  const guess = String(derived.fromAnswers.sectioningMode?.value ?? "dynamic")
  const chosen = String(derived.effective.sectioningMode?.value ?? guess)
  const labelId = "gd-sectioning"
  // With activities on, the split decides which exercises can become activities; with them off, only how the page reads.
  const activities = derived.effective.activitiesGenerator?.value === true
  const line: Record<(typeof MODES)[number], string> = activities
    ? {
        dynamic: t`Reading and exercises on a page become separate parts, so each exercise can become an activity.`,
        page: t`Each page stays one part. An exercise becomes an activity only when it fills its page.`,
      }
    : {
        dynamic: t`Headings, text and pictures on a page become separate parts, each laid out on its own.`,
        page: t`Each page stays one part, laid out as a whole.`,
      }
  const order = [guess, ...MODES.filter((m) => m !== guess)] as (typeof MODES)[number][]
  const options = order.map(
    (value): LookOption => ({
      value,
      label: i18n._(SETTING_VALUE.sectioningMode![value]!.name),
      line: line[value],
      look: lookOf({ ...derived.effective, sectioningMode: { value, rule: "user" } }),
      guess: value === guess,
      art: <ModeArt mode={value} />,
    }),
  )
  return (
    <div className="flex flex-col gap-2">
      <h3 id={labelId} className={QUESTION_STACKED}>
        {t`How should each page be split?`}
      </h3>
      <CompactOptionsContext.Provider value="all">
        {/* eslint-disable-next-line lingui/no-unlocalized-strings -- a setting id */}
        <LookChoices rec={rec} options={options} page={rec.previewPage} chosen={chosen} onPick={(v) => chat.override("sectioningMode", v)} file={file} labelId={labelId} />
      </CompactOptionsContext.Provider>
    </div>
  )
}

/** Whether Activities asks how pages are split: school books (the only kind split into parts). */
export function asksSectioning(chat: Answers): boolean {
  return chat.derived?.fromAnswers.preset?.value === "textbook"
}

/** The mode's picture (public/add-book/sectioning-*.png), with the stage's diagram until it loads. */
function ModeArt({ mode }: { mode: (typeof MODES)[number] }) {
  return <Illustration name={`sectioning-${mode}`} fallback={<ModeDiagram mode={mode} />} />
}

function ModeDiagram({ mode }: { mode: (typeof MODES)[number] }) {
  const Art = MODE_ART[mode]
  return (
    <span className="absolute inset-0 flex items-center justify-center" style={ART_STYLE}>
      <span className="block w-max shrink-0 scale-[0.75]">
        <Art />
      </span>
    </span>
  )
}
