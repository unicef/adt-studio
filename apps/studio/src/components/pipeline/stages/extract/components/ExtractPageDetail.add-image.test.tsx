// @vitest-environment jsdom
import React, { type ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
const translate = (strings: TemplateStringsArray | { message: string }, ...values: unknown[]): string =>
  "message" in strings ? strings.message : strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "")
vi.mock("@lingui/core/macro", () => ({ plural: (n: number, forms: { one: string; other: string }) => (n === 1 ? forms.one : forms.other).replace("#", String(n)),  msg: (s: TemplateStringsArray, ...v: unknown[]) => ({message: translate(s, ...v)}) }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({children}: {children: ReactNode}) => <>{children}</>, useLingui: () => ({t: translate, i18n: {_: (d: {message: string}) => d.message}}) }))
vi.mock("../../../components/floating-save", () => ({useFloatingSave: () => {}, PendingChip: ({children}: {children: ReactNode}) => <>{children}</>}))
vi.mock("@/components/ui/sonner", () => ({toast: {success: vi.fn(), error: vi.fn()}}))
vi.mock("@/hooks/use-pages", () => ({ usePage: () => ({data: currentPage, isLoading: false}), usePageImage: () => ({data: {imageBase64: "PAGE"}}) }))
vi.mock("@/hooks/use-debug", () => ({useActiveConfig: () => ({})}))
vi.mock("@/hooks/use-api-key", () => ({useApiKey: () => ({}), useBookStructuredTextAvailability: () => false}))
vi.mock("@/hooks/use-book-run", () => ({useBookRun: () => ({stageState: () => "idle", stepState: () => "idle"})}))
// Stand-in crop dialog: "Apply crop" hands a blob to onApply like the real one,
// which swallows the rejection and stays open for a retry.
vi.mock("@/components/pipeline/stages/storyboard/components/ImageCropDialog", () => ({
  ImageCropDialog: ({imageSrc, onApply}: {imageSrc: string; onApply: (blob: Blob) => Promise<void>}) => (
    <div data-testid="crop-dialog" data-src={imageSrc}>
      <button type="button" onClick={() => { void onApply(new Blob(["crop"])).catch(() => {}) }}>Apply crop</button>
    </div>
  ),
  pageBoundsToCropRect: vi.fn(),
}))
vi.mock("@/components/pipeline/stages/storyboard/components/SegmentPreviewDialog", () => ({ SegmentPreviewDialog: () => null }))
vi.mock("@/api/client", () => ({BASE_URL: "", api: {
  updateImageClassification: vi.fn(),
  listBookImages: vi.fn(),
  uploadNewImage: vi.fn(),
  uploadCroppedImage: vi.fn(),
  getVersionHistory: vi.fn(),
  restoreVersion: vi.fn(),
}}))
const {api} = await import("@/api/client")
const {ExtractPageDetail} = await import("./ExtractPageDetail")
const scrollIntoView = vi.fn()
Element.prototype.scrollIntoView = scrollIntoView
let client: QueryClient
const page = {
  pageNumber: 1,
  pageId: "pg001",
  imagesMeta: [],
  versions: {imageClassification: 2},
  imageClassification: {images: [
    {imageId: "pg001_page", isPruned: true, reason: "full-page render"},
    {imageId: "pg001_im001", isPruned: false},
    {imageId: "pg001_im002", isPruned: true, reason: "manual"},
  ]},
}
// A fully scanned page: extraction found no images, only the full-page render.
const scannedPage = {...page, imageClassification: {images: [{imageId: "pg001_page", isPruned: true, reason: "full-page render"}]}}
let currentPage: typeof page = page
function setup() {
  client = new QueryClient({defaultOptions: {queries: {retry: false}}})
  return render(<QueryClientProvider client={client}><ExtractPageDetail bookLabel="book" pageId="pg001" /></QueryClientProvider>)
}
function openAddDialog() {
  fireEvent.click(screen.getByRole("button", {name: "Add image"}))
}
beforeEach(() => {
  vi.clearAllMocks()
  currentPage = page
  vi.mocked(api.updateImageClassification).mockResolvedValue({version: 3})
})
afterEach(() => { cleanup(); client?.clear() })

it("adds an image picked from the book, offering only images not already on the page", async () => {
  vi.mocked(api.listBookImages).mockResolvedValue({images: [
    {imageId: "pg001_im001", pageId: "pg001", width: 100, height: 100, source: "extract"},
    {imageId: "pg001_im002", pageId: "pg001", width: 100, height: 100, source: "extract"},
    {imageId: "pg003_page", pageId: "pg003", width: 800, height: 1000, source: "page"},
    {imageId: "pg003_im001", pageId: "pg003", width: 200, height: 150, source: "extract"},
  ]})
  setup()
  openAddDialog()
  fireEvent.click(screen.getByRole("button", {name: /Pick from book/}))
  const candidate = await screen.findByRole("button", {name: /pg003_im001/})
  // Already on this page (kept or pruned) and full-page renders are not offered.
  expect(screen.queryByRole("button", {name: /pg001_im001/})).toBeNull()
  expect(screen.queryByRole("button", {name: /pg001_im002/})).toBeNull()
  expect(screen.queryByRole("button", {name: /pg003_page/})).toBeNull()
  fireEvent.click(candidate)
  await act(async () => { fireEvent.click(screen.getByRole("button", {name: "Add Image"})) })
  expect(api.updateImageClassification).toHaveBeenCalledWith("book", "pg001", {images: [
    ...page.imageClassification.images,
    {imageId: "pg003_im001", isPruned: false},
  ]})
})

it("uploads a file and adds it to the page in one request", async () => {
  vi.mocked(api.uploadNewImage).mockResolvedValue({imageId: "pg001_upload1", width: 40, height: 30, imageFilteringVersion: 3})
  const createObjectURL = vi.fn(() => "blob:preview")
  Object.assign(URL, {createObjectURL, revokeObjectURL: vi.fn()})
  const {container} = setup()
  openAddDialog()
  fireEvent.click(screen.getByRole("button", {name: /Upload image/}))
  const file = new File(["png"], "figure.png", {type: "image/png"})
  fireEvent.change(container.querySelector("input[type=file]")!, {target: {files: [file]}})
  await act(async () => { fireEvent.click(screen.getByRole("button", {name: "Add Image"})) })
  expect(api.uploadNewImage).toHaveBeenCalledWith("book", "pg001", file, {addToPage: true})
  // The server adds it to the page's image list; no second save to fail.
  expect(api.updateImageClassification).not.toHaveBeenCalled()
})

it("brings a failed upload's error into view", async () => {
  vi.mocked(api.uploadNewImage).mockRejectedValue(new Error("This image type is not supported."))
  Object.assign(URL, {createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn()})
  const {container} = setup()
  openAddDialog()
  fireEvent.click(screen.getByRole("button", {name: /Upload image/}))
  fireEvent.change(container.querySelector("input[type=file]")!, {target: {files: [new File(["png"], "figure.png", {type: "image/png"})]}})
  await act(async () => { fireEvent.click(screen.getByRole("button", {name: "Add Image"})) })
  const notice = screen.getByRole("alert")
  expect(notice.textContent).toBe("This image type is not supported.")
  expect(scrollIntoView.mock.contexts).toContain(notice)
})

// The server creates the crop and adds it to the page atomically, so a failed
// request leaves nothing behind and the retry is the only image created.
it("crops a new image from this page in one request, keeping the crop open to retry when it fails", async () => {
  vi.mocked(api.uploadCroppedImage)
    .mockRejectedValueOnce(new Error("Add failed"))
    .mockResolvedValueOnce({imageId: "pg001_crop1", width: 50, height: 50, imageFilteringVersion: 3})
  setup()
  openAddDialog()
  fireEvent.click(screen.getByRole("button", {name: /Crop from page/}))
  expect(screen.getByTestId("crop-dialog").getAttribute("data-src")).toBe("data:image/png;base64,PAGE")

  await act(async () => { fireEvent.click(screen.getByRole("button", {name: "Apply crop"})) })
  expect(screen.getByText("Add failed")).toBeTruthy()
  expect(screen.getByTestId("crop-dialog")).toBeTruthy()

  await act(async () => { fireEvent.click(screen.getByRole("button", {name: "Apply crop"})) })
  expect(api.uploadCroppedImage).toHaveBeenCalledTimes(2)
  expect(api.uploadCroppedImage).toHaveBeenLastCalledWith("book", "pg001", "pg001", expect.any(Blob), {addToPage: true})
  expect(api.updateImageClassification).not.toHaveBeenCalled()
  await waitFor(() => expect(screen.queryByTestId("crop-dialog")).toBeNull())
})

it("keeps unsaved prune choices unsaved, with the added image joined to them", async () => {
  vi.mocked(api.uploadCroppedImage).mockResolvedValue({imageId: "pg001_crop1", width: 50, height: 50, imageFilteringVersion: 3})
  setup()
  fireEvent.click(screen.getByTitle("Prune image"))
  openAddDialog()
  fireEvent.click(screen.getByRole("button", {name: /Crop from page/}))
  await act(async () => { fireEvent.click(screen.getByRole("button", {name: "Apply crop"})) })
  expect(api.updateImageClassification).not.toHaveBeenCalled()
  // Still pending: pg001_im001 shows as pruned, and the new crop is listed.
  expect(screen.getAllByTitle("Unprune image")).toHaveLength(2)
  expect(screen.getByAltText("pg001_crop1")).toBeTruthy()
})

it("lists what the source assessment found on the page, under its images", () => {
  setup()
  expect(document.querySelector("[data-source-page-findings]")).toBeNull()
  cleanup()

  currentPage = {...page, sourceFindings: [{
    id: "f1", kind: "raster-overlay-split", severity: "warning", pageIds: ["pg001"], params: {},
    evidence: [{pageId: "pg001", imageId: "pg001_im001"}], recommendation: {type: "action", action: "figure-cleanup"},
  }]} as typeof page
  setup()
  const list = document.querySelector("[data-source-page-findings]")!
  expect(list.querySelectorAll("li")).toHaveLength(1)
  expect(list.querySelector("code")?.textContent).toBe("pg001_im001")
})

it("offers cropping on a scanned page with no extracted images", async () => {
  currentPage = scannedPage
  vi.mocked(api.uploadCroppedImage).mockResolvedValue({imageId: "pg001_crop1", width: 50, height: 50, imageFilteringVersion: 2})
  setup()
  openAddDialog()
  fireEvent.click(screen.getByRole("button", {name: /Crop from page/}))
  await act(async () => { fireEvent.click(screen.getByRole("button", {name: "Apply crop"})) })
  expect(api.uploadCroppedImage).toHaveBeenCalledWith("book", "pg001", "pg001", expect.any(Blob), {addToPage: true})
  await waitFor(() => expect(screen.queryByTestId("crop-dialog")).toBeNull())
})
