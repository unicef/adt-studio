// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react"
import { beforeEach, expect, it, vi } from "vitest"
import type { SignLanguageVideo } from "@/api/client"

const api = vi.hoisted(() => ({ upload: vi.fn(), assign: vi.fn() }))
vi.mock("@lingui/react/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).reactMacro)
vi.mock("@/hooks/use-sign-language-videos", () => ({ useUploadSignLanguageVideo: () => ({ mutateAsync: api.upload }), useAssignSignLanguageVideo: () => ({ mutateAsync: api.assign }) }))
const { useVideoUploads } = await import("./useVideoUploads")

const videos = [{ videoId: "old", sectionId: "s1" }] as SignLanguageVideo[]
const file = new File(["x"], "new.mp4", { type: "video/mp4" })
beforeEach(() => vi.resetAllMocks())

it("takes the old video off the section once the new one is on it", async () => {
  api.upload.mockResolvedValue({ videoId: "new" })
  const { result } = renderHook(() => useVideoUploads("book", videos))
  act(() => result.current.add([file], "s1"))
  await waitFor(() => expect(api.assign.mock.calls.map(([call]) => call)).toEqual([{ videoId: "new", sectionId: "s1" }, { videoId: "old", sectionId: null }]))
})

it("leaves the old video where it is when the new file doesn't arrive", async () => {
  api.upload.mockRejectedValue(new Error("Too big"))
  const { result } = renderHook(() => useVideoUploads("book", videos))
  act(() => result.current.add([file], "s1"))
  await waitFor(() => expect(result.current.pending[0]).toMatchObject({ state: "failed", error: "Too big", retryable: true }))
  expect(api.assign).not.toHaveBeenCalled()
})

it("leaves the old video where it is when the new one can't be placed", async () => {
  api.upload.mockResolvedValue({ videoId: "new" })
  api.assign.mockRejectedValue(new Error("busy"))
  const { result } = renderHook(() => useVideoUploads("book", videos))
  act(() => result.current.add([file], "s1"))
  await waitFor(() => expect(result.current.pending[0]).toMatchObject({ state: "failed" }))
  expect(api.assign.mock.calls.map(([call]) => call)).toEqual([{ videoId: "new", sectionId: "s1" }])
})

it("shows no card for an uploaded video that was removed afterwards", async () => {
  api.upload.mockResolvedValue({ videoId: "new" })
  const { result, rerender } = renderHook(({ list }) => useVideoUploads("book", list), { initialProps: { list: [] as SignLanguageVideo[] } })
  act(() => result.current.add([file], null))
  await waitFor(() => expect(result.current.pending[0]).toMatchObject({ videoId: "new" }))
  rerender({ list: [{ videoId: "new", sectionId: null }] as SignLanguageVideo[] })
  expect(result.current.pending).toEqual([])
  rerender({ list: [] })
  expect(result.current.pending).toEqual([])
})
