// @vitest-environment jsdom
import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { AlertTriangle } from "lucide-react"

const { tMock } = vi.hoisted(() => ({
  tMock(strings: TemplateStringsArray | string, ...values: unknown[]) {
    if (typeof strings === "string") return strings
    return strings.map((part, i) => part + (i < values.length ? String(values[i]) : "")).join("")
  },
}))
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: tMock }),
  Trans: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}))
vi.mock("@lingui/core/macro", () => ({
  msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ id: tMock(strings, ...values) }),
  plural: (_value: number, cases: { other: string }) => cases.other,
}))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ cancelRun: vi.fn() }) }))
vi.mock("@/components/app/screens/pipeline/runs/useRunActivity", () => ({ useOptionalStageActivity: () => null }))
vi.mock("@/components/app/screens/pipeline/runs/view/useRunProgress", () => ({ useRunProgress: () => null }))
vi.mock("@/components/app/screens/pipeline/runs/view/RunMeter", () => ({ RunMeter: () => null }))
vi.mock("@/components/app/screens/pipeline/steps/shared/problems/ProblemActionButton", () => ({
  ProblemActionButton: ({ label }: { label: string }) => <button type="button">{label}</button>,
}))
vi.mock("../notes/NoteRow", () => ({ NoteRow: () => null }))

const outcome = {
  slug: "glossary",
  kind: "partial",
  tone: "warn",
  icon: AlertTriangle,
  title: "4 of 20 parts couldn't be read",
  body: "The AI service was busy.",
  details: "Error: 429 Too Many Requests (rate_limit_exceeded)",
  extras: [],
  pages: [],
  items: 0,
  fresh: false,
  action: { label: "Try again", onClick: vi.fn() },
}
vi.mock("@/components/app/screens/pipeline/outcome/useStageOutcome", () => ({
  useStageOutcome: () => ({ outcome, others: 0 }),
}))

import { ResultsStatusRow } from "./ResultsStatusRow"

afterEach(cleanup)

describe("page-by-page notice row (board card 13)", () => {
  it("keeps Details on a failed row: it opens the raw error with Copy", () => {
    render(<ResultsStatusRow look="notice" label="bk" slug="glossary" hex="#65a30d" outcome={{}} />)
    fireEvent.click(screen.getByRole("button", { name: "Details" }))
    expect(screen.getByText(outcome.details)).toBeTruthy()
    expect(screen.getByRole("button", { name: "Copy details" })).toBeTruthy()
  })
})
