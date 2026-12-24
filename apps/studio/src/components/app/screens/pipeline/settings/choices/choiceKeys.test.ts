// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest"
import { rememberStageOutput, rememberStageStates } from "@/components/app/screens/pipeline/shared/stageMemory"
import { withoutKeys } from "../StepSettingsDialog/restoreDefaults"
import { isDialogTab } from "../StepSettingsDialog/stepLevels"
import { firstSettingsTab, showsResults } from "./choiceKeys"

beforeEach(() => localStorage.clear())

describe("the Main choices tab", () => {
  it("is there only while the step shows results", () => {
    expect(showsResults("book", "glossary", "idle")).toBe(false)
    expect(showsResults("book", "glossary", "done")).toBe(true)
    rememberStageOutput("book", "glossary", "empty")
    expect(showsResults("book", "glossary", "done")).toBe(false)
    rememberStageOutput("book", "glossary", "results")
    expect(showsResults("book", "glossary", "idle")).toBe(true)
  })

  it("goes by the real output where it is known", () => {
    expect(showsResults("book", "storyboard", "idle", true)).toBe(true)
    expect(showsResults("book", "storyboard", "done", false)).toBe(false)
  })

  it("opens first once there are results, and never for a step with no choices", () => {
    rememberStageStates("book", { sectioning: "done" })
    expect(firstSettingsTab("book", "sectioning", "general")).toBe("choices")
    rememberStageStates("book", { sectioning: "idle", "easy-read": "done" })
    expect(firstSettingsTab("book", "sectioning", "general")).toBe("general")
    expect(firstSettingsTab("book", "easy-read", "general")).toBe("general")
  })

  it("is a tab only for the steps that have choices", () => {
    expect(isDialogTab("glossary", "choices")).toBe(true)
    expect(isDialogTab("easy-read", "choices")).toBe(false)
  })
})

describe("withoutKeys", () => {
  it("takes one entry out of an object setting and keeps the rest", () => {
    expect(withoutKeys({ speech: { word_highlighting: true, voice: "x" }, toc_mode: "generate" }, ["speech.word_highlighting", "toc_mode"])).toEqual({ speech: { voice: "x" } })
  })
  it("drops an object setting left with nothing", () => {
    expect(withoutKeys({ page_sectioning: { mode: "page" } }, ["page_sectioning.mode"])).toEqual({})
  })
})
