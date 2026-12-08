import type { CSSProperties } from "react"
import { useLingui } from "@lingui/react/macro"
import type { SetupRecommendation } from "@adt/types"
import { SETTING_VALUE } from "../../engine/words"
import { LookChoices } from "../shared/PreviewChoices"
import { settingOptions } from "./settingOptions"
import type { Answers } from "../shared/useAnswers"
import { CompactOptionsContext } from "../shared/optionsLayout"
import { QUESTION_STACKED } from "./SurePick"
import { Illustration } from "../../../core/Illustration"
import { DynamicModeDiagram, PageModeDiagram } from "@/components/pipeline/stages/sectioning/components/SectioningModeVisual"

const MODE_ART = { dynamic: DynamicModeDiagram, page: PageModeDiagram } as const
const ART_STYLE = { "--accent-color": "#2B7FFF" } as CSSProperties

const MODES = ["dynamic", "page"] as const

export function SectioningPick({ rec, chat, file }: { rec: SetupRecommendation; chat: Answers; file: File | null | undefined }) {
  const { i18n, t } = useLingui()
  const derived = chat.derived!
  const guess = String(derived.fromAnswers.sectioningMode?.value ?? "dynamic")
  const chosen = String(derived.effective.sectioningMode?.value ?? guess)
  const labelId = "gd-sectioning"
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
  // eslint-disable-next-line lingui/no-unlocalized-strings -- a setting id, never shown
  const { options, onPick } = settingOptions(chat, "sectioningMode", order, guess, (value) => ({
    label: i18n._(SETTING_VALUE.sectioningMode![value]!.name),
    line: line[value],
    art: <ModeArt mode={value} />,
  }))
  return (
    <div className="flex flex-col gap-2">
      <h3 id={labelId} className={QUESTION_STACKED}>
        {t`How should each page be split?`}
      </h3>
      <CompactOptionsContext.Provider value="all">
        <LookChoices rec={rec} options={options} page={rec.previewPage} chosen={chosen} onPick={onPick} file={file} labelId={labelId} />
      </CompactOptionsContext.Provider>
    </div>
  )
}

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
