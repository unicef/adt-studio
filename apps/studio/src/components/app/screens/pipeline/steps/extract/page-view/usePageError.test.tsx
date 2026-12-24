// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, expect, it, vi } from "vitest"
import type { PageDetail } from "@/api/client"
import type { CheckNav } from "../../shared/page-view/checkNav"
import type { PageCheck } from "./usePageCheck"

const text = vi.hoisted(() => (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((all, part, index) => all + part + (values[index] ?? ""), ""))
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: text }) }))
vi.mock("@lingui/core/macro", () => ({ msg: text, plural: () => "" }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "" }) }))
vi.mock("@/components/pipeline/components/change-summary", () => ({ usePendingChanges: () => ({ label: null, labelKey: "", hasChanges: false }) }))
vi.mock("@/api/client", () => ({ BASE_URL: "", api: { segmentImage: vi.fn() } }))
const { api } = await import("@/api/client")
const { useExtractImages } = await import("../useExtractImages")
const { usePageError } = await import("./usePageError")
const { CheckBar } = await import("./parts/CheckBar")

const page = { pageId: "pg001", pageNumber: 1, imageClassification: { images: [{ imageId: "a", isPruned: false }] } } as unknown as PageDetail
const check = { toCheck: [], open: 0, checked: false } as unknown as PageCheck
const nav = { scope: "all", nextToCheck: null, remaining: 0, lookTotal: 0, failed: null } as unknown as CheckNav

/** The page's check bar over the real picture actions. */
function Page() {
  const images = useExtractImages("book", "pg001", page, false, { autoSave: true })
  return (
    <>
      <button onClick={() => images.segment.mutate("a")}>Split into parts</button>
      <CheckBar check={check} nav={nav} page={page} saveError={usePageError(images.segmentError)} />
    </>
  )
}

afterEach(cleanup)

it("shows why Split into parts failed, lets it be dismissed, and shows the same reason again after another try", async () => {
  vi.mocked(api.segmentImage).mockRejectedValue(new Error("The AI did not answer"))
  render(<QueryClientProvider client={new QueryClient()}><Page /></QueryClientProvider>)
  for (const _try of [1, 2]) {
    await act(async () => void fireEvent.click(screen.getByText("Split into parts")))
    await waitFor(() => expect(screen.getByText("The AI did not answer")).toBeTruthy())
    expect(screen.getByText("Your change was not saved")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(screen.queryByText("The AI did not answer")).toBeNull()
  }
})
