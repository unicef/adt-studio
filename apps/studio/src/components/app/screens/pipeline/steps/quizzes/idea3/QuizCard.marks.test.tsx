// @vitest-environment jsdom
import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"

const { tMock } = vi.hoisted(() => ({
  tMock(strings: TemplateStringsArray, ...values: unknown[]) {
    return strings.map((part, i) => part + (i < values.length ? String(values[i]) : "")).join("")
  },
}))
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: tMock }),
  Trans: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}))
vi.mock("@/api/client", () => ({ getPageThumbnailUrl: () => "" }))
vi.mock("@/components/app/ui/KeptImage", () => ({ KeptImage: () => null }))
vi.mock("../../shared/list/DraftField", () => ({ DraftField: ({ value }: { value: string }) => <span>{value}</span> }))

import { QuizCard } from "./QuizCard"
import type { QuizRowContext } from "../QuizRowItem"
import type { QuizRow } from "../quizRows"

const ctx = {
  label: "bk", hex: "#ea580c", locked: false, ratio: 0.75, pageNumbers: new Map([["pg004", 4]]), rangeOf: () => "2–4",
  isEdited: () => false, onOpenPage: vi.fn(), onOpenThumb: vi.fn(), onQuiz: vi.fn(), onOption: vi.fn(), onRemove: vi.fn(), onUndo: vi.fn(),
} satisfies QuizRowContext
const quiz = (source?: "ai" | "manual") =>
  ({ quizId: "qz001", quizIndex: 0, afterPageId: "pg004", pageIds: ["pg004"], question: "Why?", answerIndex: 0, options: [{ text: "A", explanation: "" }, { text: "B", explanation: "" }], source }) as unknown as QuizRow

afterEach(cleanup)

describe("Quizzes lasting edited mark (board card 12, E3)", () => {
  it.each([
    ["manual", "Edited manually"],
    [undefined, "Legacy · protected"],
  ] as const)("a saved quiz with source %s shows develop's %s mark", (source, mark) => {
    render(<QuizCard quiz={quiz(source)} position={1} ctx={ctx} />)
    expect(screen.getByText(mark)).toBeTruthy()
  })

  it("an AI quiz shows no mark", () => {
    render(<QuizCard quiz={quiz("ai")} position={1} ctx={ctx} />)
    expect(screen.queryByText("Edited manually")).toBeNull()
    expect(screen.queryByText("Legacy · protected")).toBeNull()
  })
})
