// @vitest-environment jsdom
import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ navigate: vi.fn(), previewImport: vi.fn(), importBook: vi.fn(), success: vi.fn(), error: vi.fn() }))
const text = (strings: TemplateStringsArray, ...values: unknown[]) =>
  strings.reduce((all, part, index) => all + part + (values[index] ?? ""), "")
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: text }) }))
vi.mock("@lingui/core/macro", () => ({
  msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ id: text(strings, ...values), message: text(strings, ...values) }),
  plural: (_count: number, forms: { other: string }) => forms.other,
}))
vi.mock("@tanstack/react-router", async (original) => ({ ...(await original<object>()), useNavigate: () => mocks.navigate }))
vi.mock("@/components/ui/sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }))
vi.mock("@/components/ui/file-drop-overlay", () => ({ useFileDropZone: () => ({ overlay: null }) }))
vi.mock("@/api/client", async (original) => {
  const client = await original<typeof import("@/api/client")>()
  return { ...client, api: { ...client.api, previewImport: mocks.previewImport, importBook: mocks.importBook } }
})

const { useImportFlow } = await import("./useImportFlow")

async function startImport() {
  mocks.previewImport.mockResolvedValue({ title: "Raven", validationError: null })
  let finish!: (book: { label: string; title: string }) => void
  let fail!: (error: Error) => void
  mocks.importBook.mockReturnValue(new Promise((resolve, reject) => { finish = resolve; fail = reject }))
  const client = new QueryClient()
  const hook = renderHook(() => useImportFlow(), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  })
  await act(async () => { hook.result.current.choose(new File(["zip"], "raven.zip", { type: "application/zip" })) })
  await waitFor(() => expect(hook.result.current.action).toBe("import"))
  await act(async () => { hook.result.current.submit() })
  await waitFor(() => expect(mocks.importBook).toHaveBeenCalled())
  return { ...hook, finish, fail }
}

describe("useImportFlow", () => {
  afterEach(() => { vi.clearAllMocks() })

  it("opens the new book when the page is still there", async () => {
    const { finish } = await startImport()
    await act(async () => { finish({ label: "raven", title: "Raven" }) })
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(1))
    expect(mocks.success).not.toHaveBeenCalled()
  })

  it("offers the new book, without opening it, to someone who left the page", async () => {
    const { finish, unmount } = await startImport()
    unmount()
    await act(async () => { finish({ label: "raven", title: "Raven" }) })
    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Raven was added to your library", expect.anything()))
    expect(mocks.navigate).not.toHaveBeenCalled()
    mocks.success.mock.calls[0][1].action.onClick()
    expect(mocks.navigate).toHaveBeenCalledTimes(1)
  })

  it("says so when an import fails after the page was left", async () => {
    const { fail, unmount } = await startImport()
    unmount()
    await act(async () => { fail(new Error("disk")) })
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("The import didn’t finish", expect.anything()))
  })
})
