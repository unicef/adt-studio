// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"

vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)) }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ i18n: { locale: "en", _: (m: { id: string }) => m.id }, t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
const { BackgroundTasks } = await import("./BackgroundTasks")
type Tasks = Parameters<typeof BackgroundTasks>[0]["tasks"]
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it("lists the work with its name, its progress and how long it has taken", () => {
  vi.useFakeTimers({ now: 1_000_000 })
  const tasks = [
    { taskId: "1", kind: "unknown-kind", description: "Something new", startedAt: 1_000_000 - 75_000, progressMessage: "2 of 5" },
    { taskId: "2", kind: "another", description: "", startedAt: 1_000_000 - 9_000 },
  ] as unknown as Tasks
  render(<BackgroundTasks tasks={tasks} />)
  expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toEqual(["Something new2 of 51m 15s", "another9s"])
})

it("takes no room without work", () => {
  expect(render(<BackgroundTasks tasks={[]} />).container.innerHTML).toBe("")
})
