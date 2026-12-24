// @vitest-environment jsdom
import { renderHook } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { useCheckOnOpen } from "./useCheckOnOpen"

it("checks once when the screen is ready, not again after the check", () => {
  const check = vi.fn()
  const { rerender } = renderHook(({ ready }) => useCheckOnOpen(ready, check), { initialProps: { ready: false } })
  expect(check).not.toHaveBeenCalled()
  rerender({ ready: true })
  rerender({ ready: false })
  rerender({ ready: true })
  expect(check).toHaveBeenCalledOnce()
})
