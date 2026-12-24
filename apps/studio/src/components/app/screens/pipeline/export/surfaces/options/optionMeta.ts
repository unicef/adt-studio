import { useLingui } from "@lingui/react/macro"
import { Circle, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { STAGES } from "@/components/pipeline/stage-config"

export const ACCENT_SWITCH = cn("[&_[role=switch][data-state=checked]]:bg-(--export-solid) [&_[role=switch]]:h-5 [&_[role=switch]]:w-[34px] [&_[role=switch]_span]:size-4 [&_[role=switch][data-state=checked]_span]:translate-x-3.5")

export interface StageLook {
  icon: LucideIcon
  hex: string
}

export function stageLook(slug: string): StageLook {
  const stage = STAGES.find((candidate) => candidate.slug === slug)
  return { icon: stage?.icon ?? Circle, hex: stage?.hex ?? "#4b5563" }
}

export function useOptionText() {
  const { t } = useLingui()
  return {
    /** The step's own name, as everywhere else. */
    name: getStageLabelI18n,
    hint: {
      glossary: t`Tap a word to see what it means`,
      speech: t`Narration for every page`,
      quizzes: t`Questions after the pages they cover`,
      "sign-language": t`Video next to the pages that have one`,
    } as Record<string, string>,
  }
}
