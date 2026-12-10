import type { MessageDescriptor } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import type { VariantKey } from "../variants"

export type LogStatus = "fixed" | "review" | "pending" | "pinned"

export interface LogEntry {
  status: LogStatus
  group?: MessageDescriptor
  text: MessageDescriptor
  round?: number
  variants?: VariantKey[]
}

const praticasBookId = "Pra-ticas-de-Alfabetizac-a-o-e-de-Matema-tica--Vol.-II"

export const VERIFY_LOG: Record<string, LogEntry> = {
  "extract:page-ask": { status: "pinned", text: msg`Being reworked in another PR.` },
}

export type TestingTarget = { kind: "grid"; book?: string } | { kind: "page"; pageId: string; book?: string; stateId?: string } | { kind: "state"; stateId: string; theme?: "dark" }

export interface TestingLink {
  label: MessageDescriptor
  target: TestingTarget
}

export interface TestingItem {
  id: string
  variants: VariantKey[]
  text: MessageDescriptor
  links: TestingLink[]
}

export const TESTING_NOW: Record<string, TestingItem[]> = {
  extract: [
    {
      id: "exbstate",
      variants: ["exbstate"],
      text: msg`Final Extract. The left-out banner before the AI, the AI second look (intro, running, in the background, finished), after the AI, answers in another language, part-way, all checked and nothing to check. Then open a page: Page details first with the nudge, Review shows only the left-out outlines. Buttons in simulated states never save.`,
      links: [
        { label: msg`Banner before the AI`, target: { kind: "state", stateId: "lo-banner" } },
        { label: msg`AI second look`, target: { kind: "state", stateId: "lo-ai-intro" } },
        { label: msg`After the AI`, target: { kind: "state", stateId: "lo-ai-done" } },
        { label: msg`Other language`, target: { kind: "state", stateId: "lo-ai-language" } },
        { label: msg`Dark`, target: { kind: "state", stateId: "lo-ai-done", theme: "dark" } },
      ],
    },
  ],
}
