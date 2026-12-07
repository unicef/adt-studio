// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import type { SetupRecommendation } from "@adt/types"
import type { Answers } from "../shared/useAnswers"
import textbook from "../../engine/fixtures/textbook.json"

const text = vi.hoisted(() => (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((out, part, i) => out + part + (i < v.length ? String(v[i]) : ""), ""))
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: text, i18n: { _: (m: { id: string }) => m.id } }) }))
vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray) => ({ id: s.join("") }) }))
// The cards as plain rows: value, whether it's the guess, and its line.
vi.mock("../shared/PreviewChoices", () => ({
  LookChoices: ({ options }: { options: { value: string; guess: boolean; line: string }[] }) => (
    <ul>
      {options.map((o) => (
        <li key={o.value} data-testid="card">{`${o.value}${o.guess ? " (guess)" : ""}: ${o.line}`}</li>
      ))}
    </ul>
  ),
}))
vi.mock("../../../core/Illustration", () => ({ Illustration: () => null }))
vi.mock("@/components/pipeline/stages/sectioning/components/SectioningModeVisual", () => ({ DynamicModeDiagram: () => null, PageModeDiagram: () => null }))

const { SectioningPick } = await import("./SectioningPick")

afterEach(cleanup)

const rec = textbook as unknown as SetupRecommendation
/** Just what SectioningPick reads: the rulebook's split (the guess), the split in effect, and whether activities are on. */
function chat(guess: string, chosen: string, activities: boolean): Answers {
  const decided = (value: unknown) => ({ value, rule: "x" })
  return {
    derived: {
      fromAnswers: { sectioningMode: decided(guess) },
      effective: { sectioningMode: decided(chosen), activitiesGenerator: decided(activities) },
    },
    override: vi.fn(),
  } as unknown as Answers
}
const cards = () => screen.getAllByTestId("card").map((c) => c.textContent)

describe("SectioningPick", () => {
  it("lists the rulebook's split first, marked as the guess, and keeps that order after another pick", () => {
    render(<SectioningPick rec={rec} chat={chat("page", "page", true)} file={null} />)
    expect(cards().map((c) => c!.split(":")[0])).toEqual(["page (guess)", "dynamic"])
    cleanup()
    render(<SectioningPick rec={rec} chat={chat("page", "dynamic", true)} file={null} />)
    expect(cards().map((c) => c!.split(":")[0])).toEqual(["page (guess)", "dynamic"])
  })

  it("says what the split means for activities only while they're on", () => {
    render(<SectioningPick rec={rec} chat={chat("dynamic", "dynamic", true)} file={null} />)
    expect(cards()[0]).toContain("so each exercise can become an activity")
    cleanup()
    render(<SectioningPick rec={rec} chat={chat("dynamic", "dynamic", false)} file={null} />)
    expect(cards()[0]).toContain("each laid out on its own")
    expect(cards().join(" ")).not.toContain("activity")
  })
})
