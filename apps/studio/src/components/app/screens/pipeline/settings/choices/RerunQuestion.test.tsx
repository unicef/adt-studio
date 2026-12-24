// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"

const state = vi.hoisted(() => ({ pages: [] as unknown[] }))
vi.mock("@lingui/core/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).coreMacro)
vi.mock("@lingui/react/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).reactMacro)
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (slug: string) => slug }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: state.pages }) }))
vi.mock("@/hooks/use-glossary", () => ({ useGlossary: () => ({}) }))
vi.mock("@/hooks/use-quizzes", () => ({ useQuizzes: () => ({}) }))
vi.mock("@/hooks/use-toc", () => ({ useToc: () => ({}) }))

const { RerunQuestion } = await import("./RerunQuestion")
const page = (hasRendering: boolean, ...types: string[]) => ({ hasRendering, sectionCount: types.length, sections: types.map((sectionType) => ({ sectionType })) })
const ask = () =>
  render(<RerunQuestion label="book" slug="storyboard" open saves={false} busy={false} error={null} colorClass="" downstream={[]} warning={null} onConfirm={() => {}} onCancel={() => {}} />)

afterEach(cleanup)

it("counts the custom activities a full Storyboard run would break, only on built pages", () => {
  state.pages = [page(true, "text_only", "activity_custom_a"), page(true, "activity_custom_b", "activity_custom_c"), page(false, "activity_custom_d")]
  ask()
  const text = screen.getByRole("dialog").textContent
  expect(text).toContain("Built pages2")
  expect(text).toContain("Will stop workingCustom activities3")
})

it("says nothing about them in a book without any", () => {
  state.pages = [page(true, "activity_multiple_choice")]
  ask()
  expect(screen.getByRole("dialog").textContent).not.toContain("Will stop working")
})
