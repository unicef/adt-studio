// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const query = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock("@lingui/core/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).coreMacro)
vi.mock("@lingui/react/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).reactMacro)
vi.mock("@tanstack/react-query", () => ({ useQuery: () => query.value }))
vi.mock("@/api/client", () => ({ api: {}, BASE_URL: "/api" }))
const { AddImageWindow } = await import("./AddImageWindow")

const image = (imageId: string, source = "extract") => ({ imageId, pageId: imageId.split("_")[0], width: 40, height: 30, source })
beforeEach(() => {
  query.value = { data: { images: [image("pg001_im001"), image("pg001_page"), image("pg002_im001"), image("pg003_im001"), image("pg004_x", "page")] } }
  URL.createObjectURL = () => "blob:x"
  URL.revokeObjectURL = () => {}
})
afterEach(cleanup)

const open = (props: Partial<Parameters<typeof AddImageWindow>[0]> = {}) => {
  const calls = { onPick: vi.fn(), onUpload: vi.fn(async (): Promise<string | null> => null), onGenerate: vi.fn(async (): Promise<string | null> => null), onClose: vi.fn() }
  render(<AddImageWindow label="book" pageNumber={2} excludeImageIds={new Set(["pg003_im001"])} blocked={null} generateBlocked={null} {...calls} {...props} />)
  return calls
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name })
const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }))

it("offers the book's pictures, not whole pages or what the section has, and adds the picked ones", () => {
  const { onPick, onClose } = open()
  expect(screen.getAllByRole("checkbox").map((box) => box.getAttribute("aria-label"))).toEqual(["pg001_im001", "pg002_im001"])
  expect(button("Add image").disabled).toBe(true)
  for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box)
  expect(screen.getByText("2 images selected")).toBeTruthy()
  // The filter hides pictures; what was picked stays picked.
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "PG002" } })
  expect(screen.getAllByRole("checkbox")).toHaveLength(1)
  fireEvent.click(button("Add 2 images"))
  expect(onPick).toHaveBeenCalledWith([{ imageId: "pg001_im001", width: 40, height: 30 }, { imageId: "pg002_im001", width: 40, height: 30 }])
  expect(onClose).toHaveBeenCalled()
})

it("keeps the window and the file when an upload fails, and closes when it works", async () => {
  const onUpload = vi.fn(async (): Promise<string | null> => null).mockResolvedValueOnce("Too bad")
  const { onClose } = open({ onUpload })
  tab("Upload")
  expect(button("Add image").disabled).toBe(true)
  const file = new File(["x"], "a.png", { type: "image/png" })
  fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: [file] } })
  fireEvent.click(button("Add image"))
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Too bad"))
  expect(onClose).not.toHaveBeenCalled()
  expect(screen.getByText("a.png")).toBeTruthy()
  fireEvent.click(button("Add image"))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(onUpload).toHaveBeenLastCalledWith(file)
})

it("an upload that ends after the window was closed doesn't close the next one", async () => {
  let end = (_: string | null) => {}
  const upload = new Promise<string | null>((resolve) => (end = resolve))
  const { onClose } = open({ onUpload: vi.fn(() => upload) })
  tab("Upload")
  fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "a.png", { type: "image/png" })] } })
  fireEvent.click(button("Add image"))
  cleanup()
  end(null)
  await upload
  await Promise.resolve()
  expect(onClose).not.toHaveBeenCalled()
})

it("generates on Enter, only when there is nothing to save first", async () => {
  const { onGenerate, onClose } = open()
  tab("Generate with AI")
  fireEvent.change(screen.getByRole("textbox"), { target: { value: " a raven " } })
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", shiftKey: true })
  expect(onGenerate).not.toHaveBeenCalled()
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" })
  expect(onGenerate).toHaveBeenCalledWith("a raven")
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  cleanup()
  const held = open({ generateBlocked: "Save first" })
  tab("Generate with AI")
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "a raven" } })
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" })
  expect(held.onGenerate).not.toHaveBeenCalled()
  expect(screen.getByRole("status").textContent).toBe("Save first")
  expect(button("Generate").disabled).toBe(true)
})

it("has no Generate without an AI that makes pictures, and lets the list be loaded again", () => {
  const refetch = vi.fn()
  query.value = { isError: true, refetch }
  open({ onGenerate: undefined })
  expect(screen.getAllByRole("tab")).toHaveLength(2)
  fireEvent.click(button("Try again"))
  expect(refetch).toHaveBeenCalled()
})
