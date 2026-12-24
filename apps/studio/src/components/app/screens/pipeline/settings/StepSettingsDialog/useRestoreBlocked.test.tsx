// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest"
import { renderHook } from "@testing-library/react"

const book = vi.hoisted(() => ({ stages: {} as Record<string, string>, tasks: 0 }))
vi.mock("@lingui/react/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).reactMacro)
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (slug: string) => slug.toUpperCase() }))
vi.mock("@/hooks/use-book-run", () => ({
  useBookRun: () => ({ stageState: (slug: string) => book.stages[slug] ?? "done", isRunning: Object.values(book.stages).some((state) => state === "running" || state === "queued") }),
}))
vi.mock("@/hooks/use-book-tasks", () => ({ useBookTasks: () => ({ runningCount: book.tasks }) }))

const { useRestoreBlocked } = await import("./useRestoreBlocked")
beforeEach(() => Object.assign(book, { stages: {}, tasks: 0 }))

it("names the step that runs, also when an earlier one only waits, and lets go when the run ends", () => {
  book.stages = { captions: "queued", quizzes: "running" }
  const { result, rerender } = renderHook(() => useRestoreBlocked("book"))
  expect(result.current).toBe("Wait for QUIZZES to finish.")
  book.stages = { quizzes: "error" }
  rerender()
  expect(result.current).toBeNull()
})

it("waits for work outside a step's run too", () => {
  book.tasks = 1
  expect(renderHook(() => useRestoreBlocked("book")).result.current).toBe("Wait for the current operation to finish.")
})
