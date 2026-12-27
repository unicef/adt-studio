// @vitest-environment jsdom
import React, { createContext, useContext, useState, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ApiError, type QuizzesResponse } from "@/api/client"

const actions = vi.hoisted(() => ({ stay: async () => {} }))
const join = (strings: TemplateStringsArray | { message: string }, ...values: unknown[]): string =>
  "message" in strings ? strings.message :
  strings.reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "")

// Vitest does not compile Lingui macros. Production compilation and extraction
// separately verify that these labels reach every locale.
vi.mock("@lingui/core/macro", () => ({ plural: (n: number, forms: { one: string; other: string }) => (n === 1 ? forms.one : forms.other).replace("#", String(n)), 
  msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ message: join(strings, ...values) }),
}))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: join, i18n: { _: (d: { message: string }) => d.message } }),
}))

const HeaderContext = createContext<{ setExtra: (extra: ReactNode) => void }>({ setExtra: () => {} })
vi.mock("../../components/StepViewRouter", () => ({ useStepHeader: () => useContext(HeaderContext) }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: [] }), usePageImage: () => ({}) }))
vi.mock("@/hooks/use-api-key", () => ({ useBookStructuredTextAvailability: () => false }))
vi.mock("@/hooks/use-stage-status", () => ({ useStageStatus: () => ({ isRunning: false }) }))
vi.mock("../../components/floating-save", () => ({
  useFloatingSave: (entry: {onSaveStay?: () => Promise<void>}) => { if (entry.onSaveStay) actions.stay = entry.onSaveStay },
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
const { QuizzesView } = await import("./QuizzesView")

const output = {
  generatedAt: "2026-01-01T00:00:00.000Z", language: "en", pagesPerQuiz: 1,
  quizzes: [{
    quizId: "qz1000", quizIndex: 0, afterPageId: "pg001", pageIds: [], question: "Retained question",
    options: ["A", "B", "C"].map((text) => ({ text, explanation: "Explanation" })), answerIndex: 0, reasoning: "Reason",
  }],
}
let response: QuizzesResponse
let client: QueryClient

function Harness() {
  const [extra, setExtra] = useState<ReactNode>(null)
  return <HeaderContext.Provider value={{ setExtra }}>
    <header>{extra}</header>
    <QuizzesView bookLabel="book" />
  </HeaderContext.Provider>
}

function renderView() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><Harness /></QueryClientProvider>)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal("IntersectionObserver", class {
    observe() {}
    disconnect() {}
  })
  response = { quizzes: null, version: null, historyVersion: 2 }
  vi.mocked(api.getQuizzes).mockImplementation(async () => response)
  vi.mocked(api.getVersionHistory).mockResolvedValue({ versions: [
    { version: 2, data: null },
    { version: 1, data: output },
  ] })
  vi.mocked(api.restoreVersion).mockImplementation(async (_book, _step, _item, version) => {
    response = version === 1
      ? { quizzes: output, version: 1, historyVersion: 1 }
      : { quizzes: null, version: null, historyVersion: 2 }
    return { node: "quiz-generation", itemId: "book", version }
  })
})

afterEach(() => {
  cleanup()
  client?.clear()
  vi.unstubAllGlobals()
})

describe("quiz history recovery", () => {
  it("offers retained history while inactive, restores it, and labels a later invalidation", async () => {
    renderView()
    const trigger = await screen.findByRole("button", { name: /^v\s*2\s*Invalidated$/ })
    expect(screen.queryByDisplayValue("Retained question")).toBeNull()
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole("button", { name: /^v\s*1/ }))
    await waitFor(() => expect(api.restoreVersion).toHaveBeenCalledWith("book", "quiz-generation", "book", 1, 2))
    expect(await screen.findByDisplayValue("Retained question")).toBeTruthy()
    expect(api.getVersionHistory).toHaveBeenCalledWith("book", "quiz-generation", "book", true, true)

    fireEvent.click(await screen.findByRole("button", { name: /^v\s*1$/ }))
    fireEvent.click(await screen.findByRole("button", { name: /^v\s*2\s*Invalidated/ }))
    expect(await screen.findByRole("button", { name: /^v\s*2\s*Invalidated$/ })).toBeTruthy()
    expect(screen.queryByDisplayValue("Retained question")).toBeNull()
    expect(api.restoreVersion).toHaveBeenLastCalledWith("book", "quiz-generation", "book", 2, 1)
  })

  it("keeps recovery available after a failed restore", async () => {
    vi.mocked(api.restoreVersion).mockRejectedValueOnce(new Error("Restore failed"))
    renderView()
    fireEvent.click(await screen.findByRole("button", { name: /^v\s*2\s*Invalidated$/ }))
    fireEvent.click(await screen.findByRole("button", { name: /^v\s*1/ }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(await screen.findByRole("button", { name: /^v\s*2\s*Invalidated$/ })).toBeTruthy()
    expect(screen.queryByDisplayValue("Retained question")).toBeNull()
  })

  it("does not invent history for a book that has never generated quizzes", async () => {
    response = { quizzes: null, version: null, historyVersion: null }
    renderView()
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(screen.queryByRole("button", { name: /^v\s*\d/ })).toBeNull()
    expect(api.getVersionHistory).not.toHaveBeenCalled()
  })
})

describe("sidebar attention", () => {
  it("refreshes Language and Speech attention after a quiz is deleted", async () => {
    response = { quizzes: output, version: 1, historyVersion: 1 }
    vi.mocked(api.updateQuizzes).mockResolvedValue({} as never)
    renderView()
    fireEvent.click(await screen.findByRole("button", { name: "Delete this quiz" }))
    const refresh = vi.spyOn(client, "invalidateQueries")
    fireEvent.click(await screen.findByRole("button", { name: "Delete quiz" }))
    await waitFor(() => expect(api.updateQuizzes).toHaveBeenCalled())
    await waitFor(() => expect(refresh).toHaveBeenCalledWith({ queryKey: ["books", "book", "outputs"] }))
  })
})

it("keeps a failed quiz draft and unlocks its retry without accepting overlapping edits", async () => {
  response = {quizzes: output, version: 1, historyVersion: 1}
  let fail!: () => void
  vi.mocked(api.updateQuizzes).mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = () => reject(new Error("Quiz save failed")) })).mockResolvedValue({} as never)
  renderView()
  fireEvent.change(await screen.findByDisplayValue("Retained question"), {target: {value: "Submitted question"}})
  let saved!: Promise<void>
  await act(async () => { saved = actions.stay(); void saved?.catch(() => {}) })
  const input = screen.getByDisplayValue("Submitted question") as HTMLTextAreaElement
  expect(input.matches(":disabled")).toBe(true)
  fireEvent.change(input, {target: {value: "Must not enter while saving"}})
  expect(input.value).toBe("Submitted question")
  await act(async () => { fail(); await expect(saved).rejects.toThrow("Quiz save failed") })
  expect(screen.getByDisplayValue("Submitted question")).toBeTruthy()
  expect(screen.getByRole("alert").textContent).toContain("Quiz save failed")
  await act(async () => { await actions.stay() })
  expect(api.updateQuizzes).toHaveBeenLastCalledWith("book", expect.objectContaining({quizzes: [expect.objectContaining({question: "Submitted question"})]}))
})


it("preserves a quiz draft through a background version change and failed restore", async () => {
  response = { quizzes: output, version: 2, historyVersion: 2 }
  let fail!: () => void
  vi.mocked(api.restoreVersion).mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = () => reject(new Error("Restore failed")) }))
  renderView()
  fireEvent.change(await screen.findByDisplayValue("Retained question"), {target: {value: "Manual question"}})
  fireEvent.click(screen.getByRole("button", {name: /^v\s*2$/}))
  fireEvent.click(await screen.findByRole("button", {name: /^v\s*1/}))
  expect((screen.getByDisplayValue("Manual question") as HTMLTextAreaElement).matches(":disabled")).toBe(true)
  await act(async () => {
    response = {quizzes: output, version: 3, historyVersion: 3}
    await client.invalidateQueries({queryKey: ["books", "book", "quizzes"]})
  })
  expect(screen.getByDisplayValue("Manual question")).toBeTruthy()
  await act(async () => fail())
  expect(screen.getByDisplayValue("Manual question")).toBeTruthy()
  expect((screen.getByDisplayValue("Manual question") as HTMLTextAreaElement).matches(":disabled")).toBe(false)
})

it("unlocks a failed quiz deletion for retry while retaining drafts and blocking restore during deletion", async () => {
  response = { quizzes: output, version: 2, historyVersion: 2 }
  let fail!: () => void
  vi.mocked(api.updateQuizzes).mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = () => reject(new Error("Delete failed")) })).mockResolvedValue({} as never)
  renderView()
  fireEvent.change(await screen.findByDisplayValue("Retained question"), {target: {value: "Manual question before delete"}})
  fireEvent.click(screen.getByRole("button", {name: "Delete this quiz"}))
  fireEvent.click(await screen.findByRole("button", {name: "Delete quiz"}))
  expect(screen.queryByRole("button", {name: /^v\s*2$/})).toBeNull()
  expect((screen.getByDisplayValue("Manual question before delete") as HTMLTextAreaElement).matches(":disabled")).toBe(true)
  await act(async () => { await expect(actions.stay()).rejects.toThrow("Please wait for the current operation to finish") })
  await act(async () => fail())
  expect(screen.getByDisplayValue("Manual question before delete")).toBeTruthy()
  expect(screen.getByRole("alert").textContent).toContain("Delete failed")
  fireEvent.click(screen.getByRole("button", {name: "Delete quiz"}))
  await waitFor(() => expect(api.updateQuizzes).toHaveBeenCalledTimes(2))
  expect(api.updateQuizzes).toHaveBeenLastCalledWith("book", expect.objectContaining({quizzes: []}))
})

it("locks the editor until restore and refetch finish, then permits a new draft", async () => {
  response = { quizzes: output, version: 2, historyVersion: 2 }
  let complete!: () => void
  const barrier = new Promise<void>((resolve) => { complete = resolve })
  vi.mocked(api.restoreVersion).mockImplementationOnce(async () => {
    await barrier
    response = { quizzes: { ...output, quizzes: [{ ...output.quizzes[0], question: "Old restored question" }] }, version: 1, historyVersion: 1 }
    return { node: "quiz-generation", itemId: "book", version: 1 }
  })
  renderView()
  await screen.findByDisplayValue("Retained question")
  fireEvent.click(await screen.findByRole("button", { name: /^v\s*2$/ }))
  fireEvent.click(await screen.findByRole("button", { name: /^v\s*1/ }))
  await waitFor(() => expect(api.restoreVersion).toHaveBeenCalled())
  expect(screen.getByDisplayValue("Retained question").matches(":disabled")).toBe(true)
  complete()
  await waitFor(() => expect(toast.success).toHaveBeenCalled())
  const input = screen.getByDisplayValue("Old restored question")
  expect(input.matches(":disabled")).toBe(false)
  fireEvent.change(input, { target: { value: "New draft after restore" } })
  expect(screen.getByDisplayValue("New draft after restore")).toBeTruthy()
})

it("retains a draft typed after opening history when the selected restore fails", async () => {
  vi.mocked(api.restoreVersion).mockRejectedValueOnce(new Error("Restore failed"))
  response = { quizzes: output, version: 2, historyVersion: 2 }
  renderView()
  const input = await screen.findByDisplayValue("Retained question")
  fireEvent.click(await screen.findByRole("button", { name: /^v\s*2$/ }))
  await screen.findByRole("button", { name: /^v\s*1/ })
  fireEvent.change(input, { target: { value: "Keep my draft" } })
  fireEvent.click(screen.getByRole("button", { name: /^v\s*1/ }))
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(api.restoreVersion).toHaveBeenCalledWith("book", "quiz-generation", "book", 1, 2)
  expect(screen.getByDisplayValue("Keep my draft")).toBeTruthy()
})

// #1040 / SPEC-0002 D2, AC-18: a Delete must never bypass an unresolved Save
// conflict, and a Delete's own 409 must not fold the deletion into the draft.
describe("quiz deletion against a guarded draft", () => {
  const two = {
    ...output,
    quizzes: [
      { ...output.quizzes[0], quizId: "qz1000", quizIndex: 0, question: "First question" },
      { ...output.quizzes[0], quizId: "qz1001", quizIndex: 1, question: "Second question" },
    ],
  }
  const withQuestions = (first: string, second: string) => ({
    ...two,
    quizzes: [{ ...two.quizzes[0], question: first }, { ...two.quizzes[1], question: second }],
  })
  const conflict = (message = "Quizzes changed since you started editing") => new ApiError(message, 409, "VERSION_CONFLICT")
  const lastPut = () => vi.mocked(api.updateQuizzes).mock.lastCall?.[1] as { baseVersion: number; quizzes: { quizId?: string; question: string }[] }

  async function editFirst() {
    response = { quizzes: two, version: 1, historyVersion: 1 }
    renderView()
    fireEvent.change(await screen.findByDisplayValue("First question"), { target: { value: "Draft first" } })
  }

  async function deleteSecondWithOverlappingConflict() {
    await editFirst()
    vi.mocked(api.updateQuizzes).mockImplementationOnce(async () => {
      response = { quizzes: withQuestions("Server first", "Second question"), version: 2, historyVersion: 2 }
      throw conflict()
    })
    fireEvent.click(screen.getAllByRole("button", { name: "Delete this quiz" })[1])
    fireEvent.click(await screen.findByRole("button", { name: "Delete quiz" }))
    await screen.findByRole("button", { name: /Keep my changes/ })
    expect(screen.queryByRole("button", { name: "Delete quiz" })).toBeNull()
    expect(screen.getByDisplayValue("Draft first")).toBeTruthy()
    expect(screen.getByDisplayValue("Second question")).toBeTruthy()
    expect(api.updateQuizzes).toHaveBeenCalledTimes(1)
  }

  it("keeps the target quiz in the draft after a conflicting Delete, so Save never commits the deletion", async () => {
    await deleteSecondWithOverlappingConflict()
    fireEvent.click(screen.getByRole("button", { name: /Keep my changes/ }))
    expect(api.updateQuizzes).toHaveBeenCalledTimes(1)
    vi.mocked(api.updateQuizzes).mockResolvedValue({} as never)
    await act(async () => { await actions.stay() })
    expect(api.updateQuizzes).toHaveBeenCalledTimes(2)
    expect(lastPut().baseVersion).toBe(2)
    expect(lastPut().quizzes.map((q) => [q.quizId, q.question])).toEqual([["qz1000", "Draft first"], ["qz1001", "Second question"]])
  })

  it("deletes only after an explicit retry once the conflict is resolved with my changes", async () => {
    await deleteSecondWithOverlappingConflict()
    fireEvent.click(screen.getByRole("button", { name: /Keep my changes/ }))
    vi.mocked(api.updateQuizzes).mockResolvedValue({} as never)
    fireEvent.click(screen.getAllByRole("button", { name: "Delete this quiz" })[1])
    fireEvent.click(await screen.findByRole("button", { name: "Delete quiz" }))
    await waitFor(() => expect(api.updateQuizzes).toHaveBeenCalledTimes(2))
    expect(lastPut().baseVersion).toBe(2)
    expect(lastPut().quizzes.map((q) => [q.quizId, q.question])).toEqual([["qz1000", "Draft first"]])
  })

  it("refuses Delete while a Save conflict is unresolved, even from an already open dialog, then deletes from the latest values", async () => {
    await editFirst()
    fireEvent.click(screen.getAllByRole("button", { name: "Delete this quiz" })[1])
    const confirm = await screen.findByRole("button", { name: "Delete quiz" }) as HTMLButtonElement
    vi.mocked(api.updateQuizzes).mockImplementationOnce(async () => {
      response = { quizzes: withQuestions("Server first", "Second question"), version: 2, historyVersion: 2 }
      throw conflict()
    })
    await act(async () => { await expect(actions.stay()).rejects.toThrow() })
    await waitFor(() => expect(confirm.disabled).toBe(true))
    expect(screen.getByText("Resolve conflicting edits before deleting")).toBeTruthy()
    fireEvent.click(confirm)
    await act(async () => {})
    expect(api.updateQuizzes).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(screen.getByDisplayValue("Draft first")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /Load latest saved values/ }))
    expect(screen.getByDisplayValue("Server first")).toBeTruthy()
    vi.mocked(api.updateQuizzes).mockResolvedValue({} as never)
    fireEvent.click(screen.getAllByRole("button", { name: "Delete this quiz" })[1])
    fireEvent.click(await screen.findByRole("button", { name: "Delete quiz" }))
    await waitFor(() => expect(api.updateQuizzes).toHaveBeenCalledTimes(2))
    expect(lastPut().baseVersion).toBe(2)
    expect(lastPut().quizzes.map((q) => [q.quizId, q.question])).toEqual([["qz1000", "Server first"]])
  })

  it.each([
    ["stale", conflict(), withQuestions("First question", "Server second"), 2, "Server second"],
    ["busy", new ApiError("Quiz generation is currently running. Wait for it to finish before editing quizzes.", 409), two, 1, "Second question"],
  ] as const)("retains the draft after a %s Delete without a conflict and needs an explicit retry on the new base", async (_kind, failure, latest, version, second) => {
    await editFirst()
    vi.mocked(api.updateQuizzes).mockImplementationOnce(async () => {
      response = { quizzes: latest, version, historyVersion: version }
      throw failure
    })
    fireEvent.click(screen.getAllByRole("button", { name: "Delete this quiz" })[1])
    fireEvent.click(await screen.findByRole("button", { name: "Delete quiz" }))
    await waitFor(() => expect(screen.queryByRole("button", { name: "Delete quiz" })).toBeNull())
    expect(screen.getByDisplayValue("Draft first")).toBeTruthy()
    expect(screen.getByDisplayValue(second)).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Keep my changes/ })).toBeNull()
    expect(api.updateQuizzes).toHaveBeenCalledTimes(1)
    // The draft notice still reports the rejection truthfully.
    expect(screen.getByText(failure.message)).toBeTruthy()

    vi.mocked(api.updateQuizzes).mockResolvedValue({} as never)
    fireEvent.click(screen.getAllByRole("button", { name: "Delete this quiz" })[1])
    const reopened = await screen.findByRole("dialog")
    // Nothing has been submitted from the reopened dialog, so it must not
    // replay the previous attempt's rejection.
    expect(within(reopened).queryByRole("alert")).toBeNull()
    expect(within(reopened).queryByText(failure.message)).toBeNull()
    fireEvent.click(within(reopened).getByRole("button", { name: "Delete quiz" }))
    await waitFor(() => expect(api.updateQuizzes).toHaveBeenCalledTimes(2))
    expect(lastPut().baseVersion).toBe(version)
    expect(lastPut().quizzes.map((q) => [q.quizId, q.question])).toEqual([["qz1000", "Draft first"]])
  })

  it("retains the draft and writes nothing more when the reload after a Delete conflict fails", async () => {
    await editFirst()
    vi.mocked(api.updateQuizzes).mockRejectedValueOnce(conflict())
    vi.mocked(api.getQuizzes).mockRejectedValueOnce(new Error("Reload failed"))
    fireEvent.click(screen.getAllByRole("button", { name: "Delete this quiz" })[1])
    fireEvent.click(await screen.findByRole("button", { name: "Delete quiz" }))
    await screen.findByText("Reload failed")
    expect(screen.getByDisplayValue("Draft first")).toBeTruthy()
    expect(screen.getByDisplayValue("Second question")).toBeTruthy()
    expect(api.updateQuizzes).toHaveBeenCalledTimes(1)
    // Nothing was rebased, so the dialog stays open with this attempt's error
    // beside an enabled retry, which still targets the original base.
    const open = screen.getByRole("dialog")
    expect(within(open).getByText("Quizzes changed since you started editing")).toBeTruthy()
    vi.mocked(api.updateQuizzes).mockResolvedValue({} as never)
    fireEvent.click(within(open).getByRole("button", { name: "Delete quiz" }))
    await waitFor(() => expect(api.updateQuizzes).toHaveBeenCalledTimes(2))
    expect(lastPut().baseVersion).toBe(1)
    expect(lastPut().quizzes.map((q) => [q.quizId, q.question])).toEqual([["qz1000", "Draft first"]])
  })

  it("keeps a non-conflict Delete failure in the open dialog until the retry", async () => {
    await editFirst()
    vi.mocked(api.updateQuizzes).mockRejectedValueOnce(new Error("Network unavailable"))
    fireEvent.click(screen.getAllByRole("button", { name: "Delete this quiz" })[1])
    fireEvent.click(await screen.findByRole("button", { name: "Delete quiz" }))
    const open = screen.getByRole("dialog")
    await waitFor(() => expect(within(open).getByText("Network unavailable")).toBeTruthy())
    expect(screen.getByDisplayValue("Draft first")).toBeTruthy()
    expect(screen.getByDisplayValue("Second question")).toBeTruthy()

    vi.mocked(api.updateQuizzes).mockResolvedValue({} as never)
    fireEvent.click(within(open).getByRole("button", { name: "Delete quiz" }))
    await waitFor(() => expect(api.updateQuizzes).toHaveBeenCalledTimes(2))
    expect(lastPut().baseVersion).toBe(1)
    expect(lastPut().quizzes.map((q) => [q.quizId, q.question])).toEqual([["qz1000", "Draft first"]])
  })

  // Every other test here rebases before deleting, so the query's version and
  // the guarded draft's agree. A background refetch must not move the base of
  // a draft that started earlier.
  it("deletes against the version the draft started from, not a newer background refetch", async () => {
    await editFirst()
    response = { quizzes: withQuestions("Server first", "Second question"), version: 2, historyVersion: 2 }
    await act(async () => { await client.refetchQueries({ queryKey: ["books", "book", "quizzes"] }) })
    expect(client.getQueryData<QuizzesResponse>(["books", "book", "quizzes"])?.version).toBe(2)
    expect(screen.getByDisplayValue("Draft first")).toBeTruthy()

    vi.mocked(api.updateQuizzes).mockResolvedValue({} as never)
    fireEvent.click(screen.getAllByRole("button", { name: "Delete this quiz" })[1])
    fireEvent.click(await screen.findByRole("button", { name: "Delete quiz" }))
    await waitFor(() => expect(api.updateQuizzes).toHaveBeenCalledTimes(1))
    expect(lastPut().baseVersion).toBe(1)
    expect(lastPut().quizzes.map((q) => [q.quizId, q.question])).toEqual([["qz1000", "Draft first"]])
  })
})
