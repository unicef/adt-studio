// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeAll, expect, it, vi } from "vitest"
import type { PageDetailData } from "../../page-detail/usePageDetailData"
import type { PageCheck } from "../usePageCheck"

const text = vi.hoisted(() => (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((all, part, index) => all + part + (values[index] ?? ""), ""))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>, useLingui: () => ({ t: text, i18n: { _: (value: string) => value } }) }))
vi.mock("@lingui/core/macro", () => ({ msg: text, plural: () => "" }))
const { KeptList, OthersFold } = await import("./PictureLists")
beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
})
afterEach(cleanup)

const kept = { imageId: "pg001_im001", number: 1, width: 400, height: 300 }
const left = { imageId: "pg001_im002", number: 2, width: 20, height: 20, reason: "manual" }
const check = { kept: [kept], others: [{ entry: left, item: { reason: { label: "Too small" } } }], blocked: false } as unknown as PageCheck
const data = (splitting: string | null) => {
  const images = { openCrop: vi.fn(), segment: { isPending: splitting !== null, variables: splitting, mutate: vi.fn() } }
  return { images, data: { images, storyboardRunning: false, hasProvider: true } as unknown as PageDetailData }
}

it("shows each picture's ID, and the one being split", () => {
  render(<KeptList label="b" data={data("pg001_im001").data} check={check} width="base" activeId={null} setHoverId={() => {}} />)
  expect(screen.getByRole("status").textContent).toContain("Splitting…")
  cleanup()
  render(<KeptList label="b" data={data("pg001_im002").data} check={check} width="base" activeId={null} setHoverId={() => {}} />)
  expect(screen.queryByRole("status")).toBeNull()
  expect(screen.getByText("pg001_im001")).toBeTruthy()
})

it("crops or splits a left-out picture", () => {
  const { data: page, images } = data(null)
  render(<OthersFold label="b" data={page} check={check} activeId={null} setHoverId={() => {}} defaultOpen />)
  const pick = (name: string) => {
    fireEvent.click(screen.getByRole("button", { name: "More for picture 2" }))
    fireEvent.click(screen.getByText(name))
  }
  pick("Recrop")
  expect(images.openCrop).toHaveBeenCalledWith("pg001_im002")
  pick("Split into parts")
  expect(images.segment.mutate).toHaveBeenCalledWith("pg001_im002")
})
