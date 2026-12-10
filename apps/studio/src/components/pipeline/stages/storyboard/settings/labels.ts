import { msg } from "@lingui/core/macro"
import { i18n } from "@lingui/core"
import { getSectionTypeLabel } from "@/lib/section-constants"

/** "two_column_story" → "Two Column Story" */
export function titleCase(slug: string): string {
  return slug.split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ")
}

const STRATEGY_LABEL_MSGS: Record<string, ReturnType<typeof msg>> = {
  llm: msg`AI Generated`,
  "llm-overlay": msg`AI Overlay`,
  fixed_layout: msg`Fixed Layout`,
}

/** The name of a layout (render strategy) as people see it. */
export function strategyDisplayName(slug: string): string {
  const descriptor = STRATEGY_LABEL_MSGS[slug]
  if (descriptor) return i18n._(descriptor)
  return titleCase(slug.replace(/_/g, " "))
}

/** The name of an activity type ("activity_true_false" → "True or false"). */
export function getActivityLabel(name: string): string {
  const label = getSectionTypeLabel(name)
  return label || titleCase(name.replace(/^activity_/, ""))
}

export interface ActivityStrategy {
  prompt: string
  answer_prompt?: string
  model?: string
  max_retries?: number
}
