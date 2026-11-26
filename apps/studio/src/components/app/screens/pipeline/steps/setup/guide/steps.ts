import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import type { CheckLens } from "../buildSetupChecks"

/** The Setup guide's seven steps (extract-sectioning design §4.2), in the order that matters. */
export type GuideStepKey = "pages" | "spreads" | "pictures" | "text" | "split" | "parts" | "summary"
export type GuideGroup = "read" | "split" | "then"

export interface GuideStepDef {
  key: GuideStepKey
  /** The stage screen the step lives on (routes do not change: `/extract?step=…`, `/sectioning?step=…`). */
  slug: "extract" | "sectioning"
  group: GuideGroup
  name: MessageDescriptor
  /** The lens of concept A this step shows (steps 1–4 and 6). */
  lens: "pages" | CheckLens | null
}

export const GUIDE_STEPS: readonly GuideStepDef[] = [
  { key: "pages", slug: "extract", group: "read", name: msg`Pages in the book`, lens: "pages" },
  { key: "spreads", slug: "extract", group: "read", name: msg`Two-page spreads`, lens: "spreads" },
  { key: "pictures", slug: "extract", group: "read", name: msg`Left-out pictures`, lens: "pictures" },
  { key: "text", slug: "extract", group: "read", name: msg`Text`, lens: "text" },
  { key: "split", slug: "sectioning", group: "split", name: msg`How to split`, lens: null },
  { key: "parts", slug: "sectioning", group: "split", name: msg`Parts to check`, lens: "parts" },
  { key: "summary", slug: "sectioning", group: "then", name: msg`Lay out the pages`, lens: null },
]

export const GROUP_NAME: Record<GuideGroup, MessageDescriptor> = {
  read: msg`Read the PDF`,
  split: msg`Split into parts`,
  then: msg`Then`,
}

export function isGuideStep(value: unknown): value is GuideStepKey {
  return typeof value === "string" && GUIDE_STEPS.some((step) => step.key === value)
}

/** The step a stage opens on when `?step=` is missing or belongs to the other stage. */
export function defaultStep(slug: "extract" | "sectioning", sectioned: boolean): GuideStepKey {
  if (slug === "extract") return "pages"
  return sectioned ? "parts" : "split"
}
