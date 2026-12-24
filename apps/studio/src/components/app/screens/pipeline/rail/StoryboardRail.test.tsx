// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { PipelinePage } from "../shared/usePipelineState"
import type { RailProps } from "./Rail"

const rail = vi.hoisted(() => ({ props: null as unknown }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join(""), message: strings.join("") }) }))
vi.mock("./Rail", () => ({ Rail: (props: unknown) => { rail.props = props; return null } }))
vi.mock("./PdfPageCard", () => ({ PdfPageCard: () => null }))
vi.mock("../canvas/editing/CanvasEditing", () => ({ useCanvasEditing: () => ({ dirty: false }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ skippedPageIds: new Set() }) }))
vi.mock("../outcome/useStageOutcome", () => ({ useStageOutcome: () => ({ outcome: null }) }))
vi.mock("../shared/usePageAspect", () => ({ usePageAspect: () => ({ ratio: 1 }) }))

const { StoryboardRail } = await import("./StoryboardRail")

function cardWith(hasPdf: boolean) {
  const pages: PipelinePage[] = []
  render(
    <StoryboardRail label="book" pages={pages} quizzes={[]} activePageId={null} activeQuizIndex={null} onSelect={vi.fn()} onSelectQuiz={vi.fn()} storyboardRunning={false} outdatedPageIds={new Set()} rebuild={{ rebuilding: new Set() } as never} tab="pages" onTabChange={vi.fn()} layers={null} layersDisabled={false} comparing={false} hasPdf={hasPdf} />,
  )
  return (rail.props as RailProps).card
}

describe("StoryboardRail", () => {
  afterEach(cleanup)
  it("shows the PDF page beside a row only when the book has its PDF", () => {
    expect(cardWith(true)).toBeTruthy()
    expect(cardWith(false)).toBeUndefined()
  })
})
