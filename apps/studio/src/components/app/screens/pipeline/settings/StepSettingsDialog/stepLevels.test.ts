import { describe, expect, it, vi } from "vitest"

vi.mock("@lingui/core/macro", () => ({
  msg: (strings: TemplateStringsArray) => ({ id: strings.join(""), message: strings.join("") }),
}))

const { STEP_SETTINGS_SLUGS } = await import("../slugs")
const { stepSearchOf, validateStepSettingsSearch } = await import("./settingsSearch")
const { defaultDialogTab, isDialogTab, STEP_DIALOG_LEVELS } = await import("./stepLevels")

describe("step dialog levels", () => {
  it("has an entry for every step with settings", () => {
    for (const slug of STEP_SETTINGS_SLUGS) expect(STEP_DIALOG_LEVELS[slug]).toBeDefined()
  })

  it("opens on the options level, or on the only instruction", () => {
    for (const slug of STEP_SETTINGS_SLUGS) {
      const levels = STEP_DIALOG_LEVELS[slug]
      const first = defaultDialogTab(slug)
      expect(isDialogTab(slug, first)).toBe(true)
      if (levels.optionsTab) expect(first).toBe(levels.optionsTab)
      else expect(levels.tabs).toHaveLength(1)
    }
  })

  it("lists each tab once", () => {
    for (const slug of STEP_SETTINGS_SLUGS) {
      const tabs = STEP_DIALOG_LEVELS[slug].tabs
      expect(new Set(tabs).size).toBe(tabs.length)
    }
  })

  it("does not accept old tabs that became rows", () => {
    expect(isDialogTab("extract", "overview")).toBe(false)
  })
})

describe("settings search", () => {
  it("keeps the step's own search and the way back", () => {
    const search = validateStepSettingsSearch({ from: "extract", page: "p3", scope: "look", sel: 7, junk: "x" })
    expect(search).toEqual({ from: "extract", page: "p3", scope: "look" })
    expect(stepSearchOf(search)).toEqual({ page: "p3", scope: "look" })
  })

  it("drops an unknown scope and an unknown stage", () => {
    expect(validateStepSettingsSearch({ from: "nowhere", scope: "all" })).toEqual({})
  })
})
