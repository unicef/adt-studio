// @vitest-environment jsdom
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { QuizDesignsResponse } from "@/api/client"

const join = (strings: TemplateStringsArray, ...values: unknown[]) =>
  strings.reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "")

// Vitest does not compile Lingui macros; extraction checks every locale.
vi.mock("@lingui/core/macro", () => ({
  msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ message: join(strings, ...values) }),
}))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: join, i18n: { _: (d: { message: string }) => d.message } }),
}))
vi.mock("@/api/client", async (original) => ({
  ...await original<typeof import("@/api/client")>(),
  api: { getQuizDesigns: vi.fn(), setQuizDesigns: vi.fn(), applyQuizDesign: vi.fn() },
}))

const { api } = await import("@/api/client")
const { QuizDesignPanel } = await import("./QuizDesignPanel")

const keptDesign = { markup: "legacy", styles: ["#simple-main .quiz-frame { border: 6px double teal; }"], slots: { card: { classes: ["quiz-frame"] } } }

function renderPanel(response: QuizDesignsResponse) {
  vi.mocked(api.getQuizDesigns).mockResolvedValue(response)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><QuizDesignPanel bookLabel="book" /></QueryClientProvider>)
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("QuizDesignPanel (SPEC-0030)", () => {
  it("shows nothing for a book that wasn't imported", async () => {
    const { container } = renderPanel({ available: false, quizzes: [] })
    await waitFor(() => expect(api.getQuizDesigns).toHaveBeenCalled())
    expect(container.textContent).toBe("")
  })

  it("AC-14: turns the imported design on with one switch", async () => {
    vi.mocked(api.setQuizDesigns).mockResolvedValue({ available: true, quizzes: [] })
    renderPanel({ available: true, quizzes: [{ quizId: "qz001", afterPageId: "pg002", state: "none", keepable: true, reason: null, replacedDesignOf: null, design: null }] })
    const toggle = await screen.findByRole("switch", { name: "Keep the imported quiz design" })
    expect(toggle.getAttribute("aria-checked")).toBe("false")
    fireEvent.click(toggle)
    await waitFor(() => expect(api.setQuizDesigns).toHaveBeenCalledWith("book", true, undefined))
  })

  it("AC-20: shows the kept design read-only", async () => {
    renderPanel({ available: true, quizzes: [{ quizId: "qz001", afterPageId: "pg002", state: "kept", keepable: true, reason: null, replacedDesignOf: null, design: keptDesign }] })
    expect((await screen.findByRole("switch")).getAttribute("aria-checked")).toBe("true")
    fireEvent.click(screen.getByRole("button", { name: "Show the kept design" }))
    expect(screen.getByLabelText("Kept design of qz001, read-only").textContent).toContain("border: 6px double teal")
  })

  it("AC-9: offers the design to a quiz that replaced a kept one", async () => {
    vi.mocked(api.applyQuizDesign).mockResolvedValue({ available: true, quizzes: [] })
    renderPanel({ available: true, quizzes: [{ quizId: "qz002", afterPageId: "pg002", state: "none", keepable: false, reason: "no-quiz-section", replacedDesignOf: "qz001", design: null }] })
    fireEvent.click(await screen.findByRole("button", { name: "Apply the imported design" }))
    await waitFor(() => expect(api.applyQuizDesign).toHaveBeenCalledWith("book", "qz002", "qz001"))
  })

  it("lists quizzes whose design can't be kept, with the reason", async () => {
    renderPanel({ available: true, quizzes: [
      { quizId: "qz001", afterPageId: "pg002", state: "none", keepable: true, reason: null, replacedDesignOf: null, design: null },
      { quizId: "qz002", afterPageId: "pg003", state: "none", keepable: false, reason: "markup-changed", replacedDesignOf: null, design: null },
    ] })
    expect(await screen.findByText("Not kept")).toBeTruthy()
    expect(screen.getByText(/qz002: The quiz's elements were changed/)).toBeTruthy()
  })
})
