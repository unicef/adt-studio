// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { PageDetail } from "@/api/client"
import type { Picture } from "./bookPictures"

vi.mock("@lingui/core/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).coreMacro)
vi.mock("@lingui/react/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).reactMacro)
const { PicturesBySection } = await import("./PicturesBySection")

afterEach(cleanup)

const image = (nodeId: string) => ({ nodeId, role: "image" })
const pageOf = (...sections: { nodes: unknown[]; isPruned?: boolean }[]) => ({ sectioningTree: { sections } }) as unknown as PageDetail
const picture = (id: string) => ({ id }) as Picture
const [a, b, c] = ["a", "b", "c"].map(picture)
const draw = (page: PageDetail, pictures: Picture[], selectedKey: string | null = null, all = [a, b, c]) => <PicturesBySection page={page} pictures={pictures} all={all} selectedKey={selectedKey} renderPicture={(of) => <p key={of.id}>{`picture ${of.id}`}</p>} />
const headings = () => screen.queryAllByRole("heading").map((heading) => heading.textContent)
const listed = () => screen.queryAllByText(/^picture /).map((row) => row.textContent)

it("puts each picture under its section, and says which section has none", () => {
  render(draw(pageOf({ nodes: [{ children: [image("b")] }] }, { nodes: [] }, { nodes: [image("a")] }), [a, b, c]))
  expect(headings()).toEqual(["Section 11 picture", "Section 2No pictures", "Section 31 picture", "Other images1 picture"])
  expect(listed()).toEqual(["picture b", "picture a", "picture c"])
})

it("shows one section, and goes back to all when a picture of another one is picked", () => {
  const page = pageOf({ nodes: [image("a"), image("b"), image("c")] }, { nodes: [] })
  const view = render(draw(page, [a, b, c]))
  fireEvent.click(screen.getByRole("radio", { name: "Section 2" }))
  expect(screen.getByText("No images in this section")).toBeTruthy()
  view.rerender(draw(page, [a, b, c], "pg1|a"))
  expect(listed()).toHaveLength(3)
})

it("doesn't call a section empty when the search hides its pictures", () => {
  render(draw(pageOf({ nodes: [image("a")] }, { nodes: [image("b"), image("c")] }), [b]))
  expect(headings()).toEqual(["Section 21 picture"])
})

it("has no sections on a page with one, or when the others are out of the book", () => {
  render(draw(pageOf({ nodes: [image("a"), image("b"), image("c")] }, { nodes: [], isPruned: true }), [a, b, c]))
  expect(screen.queryByRole("radiogroup")).toBeNull()
  expect(headings()).toEqual([])
  expect(listed()).toHaveLength(3)
})
