// @vitest-environment jsdom
import React from "react"
import { act, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { beforeEach, expect, it, vi } from "vitest"
import type { PageDetail } from "@/api/client"

vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: (s: TemplateStringsArray) => s.join("") }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "" }) }))
vi.mock("@/components/pipeline/components/change-summary", () => ({ usePendingChanges: () => ({ label: null, labelKey: "", hasChanges: false }) }))
vi.mock("@/api/client", () => ({ BASE_URL: "", api: { updateImageClassification: vi.fn(), uploadNewImage: vi.fn(), uploadCroppedImage: vi.fn() } }))
const { api } = await import("@/api/client")
const { useExtractImages } = await import("./useExtractImages")

const images = [
  { imageId: "a", isPruned: false },
  { imageId: "b", isPruned: true, reason: "manual" },
]
const page = { imageClassification: { images } } as unknown as PageDetail

function setup(blocked = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook(() => useExtractImages("book", "pg001", page, blocked, { autoSave: true }), { wrapper }).result
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.updateImageClassification).mockResolvedValue({ version: 2 })
})

it("puts pictures the book already has on the page, kept, after its own", async () => {
  const hook = setup()
  await act(() => hook.current.add.mutateAsync({ existing: ["b", "c"] }))
  expect(api.updateImageClassification).toHaveBeenCalledWith("book", "pg001", { images: [...images, { imageId: "c", isPruned: false }] })
})

it("creates a file or a cut piece and lists it in one request", async () => {
  vi.mocked(api.uploadNewImage).mockResolvedValue({ imageId: "up1" } as never)
  vi.mocked(api.uploadCroppedImage).mockResolvedValue({ imageId: "pg001_crop1" } as never)
  const hook = setup()
  const file = new File(["x"], "x.png")
  const crop = new Blob(["y"])
  await act(() => hook.current.add.mutateAsync({ file }))
  await act(() => hook.current.add.mutateAsync({ crop }))
  expect(api.uploadNewImage).toHaveBeenCalledWith("book", "pg001", file, { addToPage: true })
  expect(api.uploadCroppedImage).toHaveBeenCalledWith("book", "pg001", "pg001", crop, { addToPage: true })
  expect(api.updateImageClassification).not.toHaveBeenCalled()
})

it("a choice made while a picture is being added is saved after it, with the picture in it", async () => {
  let finish: (value: { imageId: string }) => void = () => {}
  vi.mocked(api.uploadNewImage).mockReturnValue(new Promise((resolve) => (finish = resolve)) as never)
  const hook = setup()
  act(() => hook.current.add.mutate({ file: new File(["x"], "x.png") }))
  await waitFor(() => expect(hook.current.add.isPending).toBe(true))
  act(() => hook.current.togglePrune("a"))
  expect(api.updateImageClassification).not.toHaveBeenCalled()
  await act(async () => finish({ imageId: "up1" }))
  await waitFor(() => expect(api.updateImageClassification).toHaveBeenCalledTimes(1))
  expect(vi.mocked(api.updateImageClassification).mock.calls[0][2]).toMatchObject({
    images: [{ imageId: "a", isPruned: true }, { imageId: "b" }, { imageId: "up1", isPruned: false }],
  })
})

it("Undo of an earlier choice keeps a picture added since", async () => {
  vi.mocked(api.uploadNewImage).mockResolvedValue({ imageId: "up1" } as never)
  const hook = setup()
  act(() => hook.current.togglePrune("a"))
  await waitFor(() => expect(hook.current.lastChange).not.toBeNull())
  await act(() => hook.current.add.mutateAsync({ file: new File(["x"], "x.png") }))
  act(() => hook.current.lastChange?.undo())
  await waitFor(() => expect(api.updateImageClassification).toHaveBeenCalledTimes(2))
  expect(vi.mocked(api.updateImageClassification).mock.calls[1][2]).toEqual({ images: [...images, { imageId: "up1", isPruned: false }] })
})

it("adds nothing while Storyboard runs", async () => {
  const hook = setup(true)
  await act(() => expect(hook.current.add.mutateAsync({ existing: ["c"] })).rejects.toThrow("Please wait"))
  expect(api.updateImageClassification).not.toHaveBeenCalled()
})
