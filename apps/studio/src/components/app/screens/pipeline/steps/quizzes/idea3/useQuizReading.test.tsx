// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { act, cleanup, renderHook } from "@testing-library/react"

const spy = vi.hoisted(() => ({ active: "q1" as string | null, go: vi.fn() }))
vi.mock("../../shared/pagebypage/useScrollSpy", () => ({ useScrollSpy: () => ({ ...spy }) }))
const { useQuizReading } = await import("./useQuizReading")

afterEach(cleanup)

it("follows the quiz at the top, and keeps a clicked one until another reaches the top", () => {
  spy.active = "q1"
  const { result, rerender } = renderHook(({ keys }) => useQuizReading({ current: null }, keys), { initialProps: { keys: ["q1", "q2", "q3"] } })
  expect(result.current.active).toBe("q1")
  act(() => result.current.pick("q3"))
  expect(result.current.active).toBe("q3")
  spy.active = "q2"
  rerender({ keys: ["q1", "q2", "q3"] })
  expect(result.current.active).toBe("q2")
  act(() => result.current.pick("q3"))
  act(() => result.current.go("q1"))
  expect(spy.go).toHaveBeenCalledWith("q1")
  expect(result.current.active).toBe("q2")
})

it("never stays on a quiz that left the list", () => {
  spy.active = "q1"
  const { result, rerender } = renderHook(({ keys }) => useQuizReading({ current: null }, keys), { initialProps: { keys: ["q1", "q2"] } })
  act(() => result.current.pick("q2"))
  rerender({ keys: ["q3"] })
  expect(result.current.active).toBe("q3")
  rerender({ keys: [] })
  expect(result.current.active).toBeNull()
})
