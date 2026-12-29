// @vitest-environment jsdom
import React, { createContext, useContext, useState, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ApiError, type QuizzesResponse } from "@/api/client"

const actions = vi.hoisted(() => ({ stay: async () => {} }))
const link = vi.hoisted(() => vi.fn())
const join = (strings: TemplateStringsArray | { message: string }, ...values: unknown[]): string =>
  "message" in strings ? strings.message :
  strings.reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "")

// Vitest does not compile Lingui macros; the real catalog strings are reused.
vi.mock("@lingui/core/macro", () => ({ plural: (n: number, forms: { one: string; other: string }) => (n === 1 ? forms.one : forms.other).replace("#", String(n)),
  msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ message: join(strings, ...values) }),
}))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: join, i18n: { _: (d: { message: string }) => d.message } }),
}))
vi.mock("@tanstack/react-router", () => ({
  Link: (props: { children: ReactNode; to: string; params: unknown; search: unknown }) => {
    link(props)
    return <a href="#history">{props.children}</a>
  },
}))

const HeaderContext = createContext<{ setExtra: (extra: ReactNode) => void }>({ setExtra: () => {} })
vi.mock("../../components/StepViewRouter", () => ({ useStepHeader: () => useContext(HeaderContext) }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: [] }), usePageImage: () => ({}) }))
vi.mock("@/hooks/use-api-key", () => ({ useBookStructuredTextAvailability: () => false }))
vi.mock("@/hooks/use-stage-status", () => ({ useStageStatus: () => ({ isRunning: false }) }))
vi.mock("../../components/floating-save", () => ({
  useFloatingSave: (entry: { onSaveStay?: () => Promise<void> }) => { if (entry.onSaveStay) actions.stay = entry.onSaveStay },
  PendingChip: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock("./components/QuizzesHintBanner", () => ({ QuizzesHintBanner: () => null }))
vi.mock("./components/QuizJumper", () => ({ QuizJumper: () => null }))
vi.mock("./AddQuizDialog", () => ({ AddQuizDialog: () => null }))
vi.mock("../../components/PageLightbox", () => ({ PageLightbox: () => null }))
vi.mock("@/api/client", async (original) => ({ ...await original<typeof import("@/api/client")>(), api: { getQuizzes: vi.fn(), getVersionHistory: vi.fn(), restoreVersion: vi.fn(), updateQuizzes: vi.fn() } }))
vi.mock("@/components/ui/sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { api } = await import("@/api/client")
const { toast } = await import("@/components/ui/sonner")
const { i18n } = await import("@lingui/core")
const { sectioningErrorMessage } = await import("@/lib/sectioning-error")
// The shared error translator runs for real; an empty catalog yields the source text.
i18n.loadAndActivate({ locale: "en", messages: {} })
const { QuizzesView } = await import("./QuizzesView")

const output = {
  generatedAt: "2026-01-01T00:00:00.000Z", language: "en", pagesPerQuiz: 1,
  quizzes: [{
    quizId: "qz1000", quizIndex: 0, afterPageId: "pg001", pageIds: [], question: "Retained question",
    options: ["A", "B", "C"].map((text) => ({ text, explanation: "Explanation" })), answerIndex: 0, reasoning: "Reason",
  }],
}
const response: QuizzesResponse = { quizzes: output, version: 2, historyVersion: 2 }
let client: QueryClient

/** The error exactly as the real client builds it from the API's 409 body. */
function historyError(raw: string) {
  const message = sectioningErrorMessage(raw, "HISTORY_REPAIR_REQUIRED")!
  return { message, error: new ApiError(message, 409, "HISTORY_REPAIR_REQUIRED") }
}
const recoverable = () => historyError("HISTORY_REPAIR_REQUIRED: quiz-generation/book@1")
const evidenceLost = () => historyError("HISTORY_REPAIR_REQUIRED: history-evidence/book@0")

function Harness({ bookLabel }: { bookLabel: string }) {
  const [extra, setExtra] = useState<ReactNode>(null)
  return <HeaderContext.Provider value={{ setExtra }}>
    <header>{extra}</header>
    <QuizzesView bookLabel={bookLabel} />
  </HeaderContext.Provider>
}

function renderView(bookLabel = "damaged-book") {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><Harness bookLabel={bookLabel} /></QueryClientProvider>)
}

async function failSave(error: ApiError) {
  vi.mocked(api.updateQuizzes).mockRejectedValueOnce(error)
  renderView()
  fireEvent.change(await screen.findByDisplayValue("Retained question"), { target: { value: "Unsaved local question" } })
  await act(async () => { await expect(actions.stay()).rejects.toBe(error) })
  await waitFor(() => expect(api.getQuizzes).toHaveBeenCalledTimes(2))
}

async function failDelete(error: ApiError) {
  vi.mocked(api.updateQuizzes).mockRejectedValueOnce(error)
  renderView()
  fireEvent.change(await screen.findByDisplayValue("Retained question"), { target: { value: "Unsaved local question" } })
  fireEvent.click(screen.getByRole("button", { name: "Delete this quiz" }))
  fireEvent.click(await screen.findByRole("button", { name: "Delete quiz" }))
  await waitFor(() => expect(api.updateQuizzes).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(api.getQuizzes).toHaveBeenCalledTimes(2))
}

function expectRecoveryLink(container: HTMLElement, book: string) {
  const links = within(container).getAllByText("Inspect history")
  expect(links).toHaveLength(1)
  expect(link).toHaveBeenLastCalledWith(expect.objectContaining({
    to: "/books/$label/$step/settings",
    params: { label: book, step: "book" },
    search: { tab: "history" },
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} })
  vi.mocked(api.getQuizzes).mockImplementation(async () => response)
  vi.mocked(api.getVersionHistory).mockResolvedValue({ versions: [{ version: 2, data: output }] })
})

afterEach(() => {
  cleanup()
  client?.clear()
  vi.unstubAllGlobals()
})

describe("quiz save errors that need History recovery", () => {
  it("links a failed Save to this book's History recovery tab, keeping the draft and error", async () => {
    const { message, error } = recoverable()
    await failSave(error)
    const alert = (await screen.findByText(message)).closest<HTMLElement>("[role=alert]")!
    expect(alert.textContent).toContain("Changes not saved")
    expectRecoveryLink(document.body, "damaged-book")
    expect(screen.getByDisplayValue("Unsaved local question")).toBeTruthy()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("links a failed Delete to this book's History recovery tab, keeping the draft and the quiz", async () => {
    const { message, error } = recoverable()
    await failDelete(error)
    await screen.findByText(message)
    expectRecoveryLink(document.body, "damaged-book")
    expect(screen.getByDisplayValue("Unsaved local question")).toBeTruthy()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("links a Delete failure that stays in the open dialog when the reload also fails", async () => {
    const { message, error } = recoverable()
    vi.mocked(api.getQuizzes).mockImplementationOnce(async () => response).mockRejectedValueOnce(new Error("Reload failed"))
    await failDelete(error)
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText(message)).toBeTruthy()
    expectRecoveryLink(dialog, "damaged-book")
    expect(screen.getByDisplayValue("Unsaved local question")).toBeTruthy()
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe("lost history tracking evidence (backup-only)", () => {
  it.each([["Save", failSave], ["Delete", failDelete]] as const)("offers no recovery link after a failed %s", async (_name, fail) => {
    const { message, error } = evidenceLost()
    expect(message).toContain("Restore a verified book backup")
    await fail(error)
    expect(await screen.findByText(message)).toBeTruthy()
    expect(screen.queryByText("Inspect history")).toBeNull()
    expect(link).not.toHaveBeenCalled()
    expect(screen.getByDisplayValue("Unsaved local question")).toBeTruthy()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("offers no link for an ordinary version conflict", async () => {
    await failSave(new ApiError("The saved content changed.", 409, "VERSION_CONFLICT"))
    expect(await screen.findByText("The saved content changed.")).toBeTruthy()
    expect(screen.queryByText("Inspect history")).toBeNull()
  })
})
