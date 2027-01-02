// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SetupRecommendation } from "@adt/types"
import textbook from "../../engine/fixtures/textbook.json"

// The macros aren't compiled under vitest; the preset constants use them.
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }) }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children?: unknown }) => children, useLingui: () => ({ t: (s: TemplateStringsArray) => s.join("") }) }))

const rec = textbook as unknown as SetupRecommendation

const form = { setFieldValue: vi.fn(), state: { values: { label: "Volcanoes" } } }
const creation = { createBook: vi.fn(), willExtract: vi.fn(() => false), startExtract: vi.fn(), openBook: vi.fn() }

const queryClient = { invalidateQueries: vi.fn() }

vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => queryClient }))
vi.mock("../../../core/wizardForm", () => ({ useWizardForm: () => form, defaultWizardValues: {} }))
// The real error classifier.
vi.mock("../../../core/useBookCreation", async () => ({
  useBookCreation: () => creation,
  classifyCreateError: (await import("../../../core/createErrors")).classifyCreateError,
}))

const { useCreateRun } = await import("./useCreateRun")

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  form.setFieldValue.mockClear()
  form.state.values = { label: "Volcanoes" }
  creation.createBook.mockReset()
  creation.willExtract.mockReset().mockReturnValue(false)
  creation.startExtract.mockReset()
  creation.openBook.mockReset()
  queryClient.invalidateQueries.mockClear()
})
afterEach(cleanup)

describe("useCreateRun", () => {
  it("reset after a created book clears the runs and unlocks a second book", async () => {
    creation.createBook.mockResolvedValue({ label: "volcanoes" })
    const { result } = renderHook(() => useCreateRun())
    await act(() => result.current.start(rec.settings, rec.id))
    expect(result.current.runs.map((r) => r.status)).toEqual(["done"])
    expect(result.current.locked).toBe(true)

    act(() => result.current.reset())
    expect(result.current.runs).toEqual([])
    expect(result.current.locked).toBe(false)

    await act(() => result.current.start(rec.settings, rec.id))
    expect(creation.createBook).toHaveBeenCalledTimes(2)
    expect(result.current.runs).toHaveLength(1)
  })

  it("doesn't let a create still running for the previous PDF land after a reset", async () => {
    const old = deferred<{ label: string }>()
    creation.createBook.mockReturnValueOnce(old.promise)
    const { result } = renderHook(() => useCreateRun())
    let pending!: Promise<void>
    act(() => {
      pending = result.current.start(rec.settings, rec.id)
    })
    expect(result.current.runs.map((r) => r.status)).toEqual(["saving"])

    act(() => result.current.reset())
    expect(result.current.locked).toBe(false)
    await act(async () => {
      old.resolve({ label: "old-book" })
      await pending
    })
    expect(result.current.runs).toEqual([])

    // The new PDF can be created while the old request was still out.
    creation.createBook.mockResolvedValueOnce({ label: "new-book" })
    await act(() => result.current.start(rec.settings, rec.id))
    await waitFor(() => expect(result.current.runs.map((r) => r.status)).toEqual(["done"]))
    expect(result.current.runs[0]!.label).toBe("new-book")
  })

  it("a failed save unlocks and keeps the attempt without extracting, and a retry creates once with the current name", async () => {
    creation.willExtract.mockReturnValue(true)
    creation.startExtract.mockResolvedValue(undefined)
    creation.createBook.mockRejectedValueOnce(new Error("disk full"))
    const { result } = renderHook(() => useCreateRun())
    await act(() => result.current.start(rec.settings, rec.id))
    expect(result.current.runs).toEqual([
      { n: 0, name: "Volcanoes", extract: true, split: false, status: "failed", failure: { kind: "failed", detail: "disk full" } },
    ])
    expect(result.current.locked).toBe(false)
    expect(creation.startExtract).not.toHaveBeenCalled()
    expect(queryClient.invalidateQueries).not.toHaveBeenCalled()

    // The retry reads the updated name from the form.
    form.state.values = { label: "  Volcanoes of Iceland " }
    const retry = deferred<{ label: string }>()
    creation.createBook.mockReturnValueOnce(retry.promise)
    let pending!: Promise<void>
    act(() => {
      pending = result.current.start(rec.settings, rec.id)
    })
    expect(result.current.runs.map((r) => r.status)).toEqual(["failed", "saving"])
    expect(result.current.runs[1]!.name).toBe("Volcanoes of Iceland")
    expect(result.current.locked).toBe(true)

    // A second click while the retry is still out doesn't start another create.
    await act(() => result.current.start(rec.settings, rec.id))
    expect(creation.createBook).toHaveBeenCalledTimes(2)
    expect(creation.createBook).toHaveBeenNthCalledWith(1, { label: "Volcanoes" }, rec.id)
    expect(creation.createBook).toHaveBeenNthCalledWith(2, { label: "  Volcanoes of Iceland " }, rec.id)

    await act(async () => {
      retry.resolve({ label: "volcanoes-of-iceland" })
      await pending
    })
    expect(result.current.runs.map((r) => r.status)).toEqual(["failed", "done"])
    expect(result.current.runs[1]).toMatchObject({ label: "volcanoes-of-iceland", extract: true })
    expect(result.current.runs[1]!.warning).toBeUndefined()
    expect(result.current.locked).toBe(true)
    expect(creation.startExtract).toHaveBeenCalledOnce()
    expect(creation.startExtract).toHaveBeenCalledWith("volcanoes-of-iceland")
  })

  it("a taken name fails as taken, invalidates the books query once without extracting, and a renamed retry creates the book", async () => {
    creation.willExtract.mockReturnValue(true)
    creation.startExtract.mockResolvedValue(undefined)
    creation.createBook.mockRejectedValueOnce(new Error("Book already exists: volcanoes"))
    const { result } = renderHook(() => useCreateRun())
    await act(() => result.current.start(rec.settings, rec.id))
    expect(result.current.runs).toEqual([
      {
        n: 0,
        name: "Volcanoes",
        extract: true,
        split: false,
        status: "failed",
        failure: { kind: "taken", detail: "Book already exists: volcanoes" },
      },
    ])
    expect(queryClient.invalidateQueries).toHaveBeenCalledOnce()
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["books"] })
    expect(result.current.locked).toBe(false)
    expect(creation.startExtract).not.toHaveBeenCalled()

    // Unlocked: a retry under a new name goes through.
    form.state.values = { label: "Volcanoes 2" }
    creation.createBook.mockResolvedValueOnce({ label: "volcanoes-2" })
    await act(() => result.current.start(rec.settings, rec.id))
    expect(creation.createBook).toHaveBeenCalledTimes(2)
    expect(creation.createBook).toHaveBeenLastCalledWith({ label: "Volcanoes 2" }, rec.id)
    expect(result.current.runs.map((r) => r.status)).toEqual(["failed", "done"])
    expect(result.current.runs[1]).toMatchObject({ name: "Volcanoes 2", label: "volcanoes-2" })
    expect(creation.startExtract).toHaveBeenCalledOnce()
    expect(creation.startExtract).toHaveBeenCalledWith("volcanoes-2")
    expect(queryClient.invalidateQueries).toHaveBeenCalledOnce()
    expect(result.current.locked).toBe(true)
  })

  it("a saved book whose extraction fails keeps its saved label and the warning, delegates open with that label, and isn't created twice", async () => {
    creation.willExtract.mockReturnValue(true)
    creation.createBook.mockResolvedValueOnce({ label: "volcanoes" })
    const extract = deferred<void>()
    creation.startExtract.mockReturnValueOnce(extract.promise)
    const { result } = renderHook(() => useCreateRun())
    let pending!: Promise<void>
    act(() => {
      pending = result.current.start(rec.settings, rec.id)
    })
    expect(result.current.runs.map((r) => r.status)).toEqual(["saving"])
    await waitFor(() => expect(result.current.runs.map((r) => r.status)).toEqual(["extracting"]))
    expect(result.current.runs[0]!.label).toBe("volcanoes")
    expect(creation.startExtract).toHaveBeenCalledWith("volcanoes")
    expect(result.current.locked).toBe(true)

    await act(async () => {
      extract.reject(new Error("No AI provider responded"))
      await pending
    })
    expect(result.current.runs).toEqual([
      { n: 0, name: "Volcanoes", extract: true, split: false, status: "done", label: "volcanoes", warning: "No AI provider responded" },
    ])
    expect(result.current.locked).toBe(true)

    result.current.open(result.current.runs[0]!.label!)
    expect(creation.openBook).toHaveBeenCalledWith("volcanoes", form.state.values)

    // The book exists: starting again doesn't create a second one.
    await act(() => result.current.start(rec.settings, rec.id))
    expect(creation.createBook).toHaveBeenCalledOnce()
    expect(creation.startExtract).toHaveBeenCalledOnce()
    expect(result.current.runs).toHaveLength(1)
  })
})
