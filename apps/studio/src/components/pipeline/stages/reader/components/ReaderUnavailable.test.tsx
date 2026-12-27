// @vitest-environment jsdom
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { api } from "@/api/client"
import { ReaderUnavailable } from "./ReaderUnavailable"

vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: ReactNode }) => <>{children}</> }))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function mount(customized: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const invalidate = vi.spyOn(client, "invalidateQueries")
  render(<QueryClientProvider client={client}><ReaderUnavailable bookLabel="book" customized={customized} /></QueryClientProvider>)
  return invalidate
}

describe("ReaderUnavailable", () => {
  it("offers no reset to a book that uses the default reader", () => {
    mount(false)
    expect(screen.getByRole("status").textContent).toContain("Books use the default reader")
    expect(screen.queryByRole("button", { name: "Reset to default" })).toBeNull()
  })

  it("AC-42: the unavailable screen resets a customized book to the default reader after confirmation", async () => {
    const follow = vi.spyOn(api, "followGlobalReader").mockResolvedValue({ version: 2 })
    const invalidate = mount(true)

    fireEvent.click(screen.getByRole("button", { name: "Reset to default" }))
    expect(follow).not.toHaveBeenCalled()
    const dialog = screen.getByRole("alertdialog")
    expect(dialog.textContent).toContain("exported with the default reader")

    fireEvent.click(within(dialog).getByRole("button", { name: "Reset to default" }))
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("This book now uses the default reader."))
    expect(follow).toHaveBeenCalledExactlyOnceWith("/books/book/reader-source")
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["books", "book", "reader-source"] })
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })

  it("keeps the confirmation open and says nothing changed when the reset fails", async () => {
    vi.spyOn(api, "followGlobalReader").mockRejectedValue(new Error("book is busy"))
    mount(true)

    fireEvent.click(screen.getByRole("button", { name: "Reset to default" }))
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Reset to default" }))
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Nothing was changed"))
    expect(screen.getByRole("alert").textContent).toContain("book is busy")
    expect(screen.getByRole("alertdialog")).toBeTruthy()
  })
})
