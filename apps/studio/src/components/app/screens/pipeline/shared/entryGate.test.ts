import { QueryClient } from "@tanstack/react-query"
import { describe, expect, it, vi } from "vitest"

const { getStepStatus, getBook } = vi.hoisted(() => ({ getStepStatus: vi.fn(), getBook: vi.fn() }))
vi.mock("@/api/client", () => ({ api: { getStepStatus, getBook } }))
import { consumeEntryGateSkip, entryStage, readEntryBook, readEntryStatus, skipEntryGateOnce } from "./entryGate"

describe("entryStage — where a book opens", () => {
  it("a new book (nothing run) opens on Extract", () => {
    expect(entryStage({ extract: "idle", sectioning: "idle", storyboard: "idle" })).toBe("extract")
  })

  it("a book whose Extract failed or is still running opens on Extract", () => {
    expect(entryStage({ extract: "error" })).toBe("extract")
    expect(entryStage({ extract: "running" })).toBe("extract")
    expect(entryStage({})).toBe("extract")
  })

  it("a book whose Sectioning has not finished opens on Sectioning", () => {
    expect(entryStage({ extract: "done", sectioning: "idle", storyboard: "idle" })).toBe("sectioning")
    expect(entryStage({ extract: "done", sectioning: "error" })).toBe("sectioning")
    expect(entryStage({ extract: "done" })).toBe("sectioning")
  })

  it("once both are done the book opens on the storyboard, built or not", () => {
    expect(entryStage({ extract: "done", sectioning: "done", storyboard: "idle" })).toBeNull()
    expect(entryStage({ extract: "done", sectioning: "done", storyboard: "done" })).toBeNull()
  })
})

describe("an imported ADT", () => {
  it("opens on the storyboard: Extract and Sectioning never run on it", () => {
    expect(entryStage({ extract: "idle", sectioning: "idle" }, { workingSource: "imported-adt" })).toBeNull()
    expect(entryStage({ extract: "idle", sectioning: "idle" }, { workingSource: "pdf" })).toBe("extract")
  })

  it("is read from the server when the cached list doesn't have it yet, as right after the import", async () => {
    const client = new QueryClient()
    client.setQueryData(["books"], [{ label: "other", workingSource: "pdf" }])
    getBook.mockResolvedValue({ label: "raven", workingSource: "imported-adt" })
    await expect(readEntryBook(client, "raven")).resolves.toMatchObject({ workingSource: "imported-adt" })
    expect(getBook).toHaveBeenCalledWith("raven")
  })
})

it("a book that can't be read opens by its run status alone, as before", async () => {
  getBook.mockRejectedValue(new Error("no answer"))
  const book = await readEntryBook(new QueryClient(), "raven")
  expect(entryStage({ extract: "idle" }, book)).toBe("extract")
})

describe("skipEntryGateOnce", () => {
  it("lets one entry through (the dock's Storyboard, a close) and only one", () => {
    skipEntryGateOnce()
    expect(consumeEntryGateSkip()).toBe(true)
    expect(consumeEntryGateSkip()).toBe(false)
  })
})

describe("readEntryStatus", () => {
  const key = ["books", "raven", "step-status"]

  it("survives the live stream cancelling the shared status query while a slow server answers", async () => {
    const client = new QueryClient()
    let answer: (status: unknown) => void = () => {}
    getStepStatus.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    const reading = readEntryStatus(client, "raven")
    // What useBookRun does as its event stream connects.
    await client.cancelQueries({ queryKey: key, exact: true })
    answer({ stages: { extract: "done" } })
    await expect(reading).resolves.toEqual({ stages: { extract: "done" } })
  })

  it("uses the status already in the cache", async () => {
    getStepStatus.mockClear()
    const client = new QueryClient()
    client.setQueryData(key, { stages: { extract: "idle" } })
    await expect(readEntryStatus(client, "raven")).resolves.toEqual({ stages: { extract: "idle" } })
    expect(getStepStatus).not.toHaveBeenCalled()
  })
})
