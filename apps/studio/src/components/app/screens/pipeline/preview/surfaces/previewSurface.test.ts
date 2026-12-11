import { describe, expect, it, vi } from "vitest"
import type { AnyRouter } from "@tanstack/react-router"
import { closePreviewSurface, openPreviewSurface } from "./previewSurface"

function fakeRouter(search: Record<string, unknown>) {
  const navigate = vi.fn()
  const back = vi.fn()
  const router = { state: { location: { pathname: "/pipeline/book/pages/pg001", search } }, navigate, history: { back } } as unknown as AnyRouter
  return { router, navigate, back }
}

describe("closePreviewSurface", () => {
  it("removes the preview from the address in place, even after it was opened with a history entry", () => {
    const { router, navigate, back } = fakeRouter({ preview: "section:pg002_sec001", lang: "en" })
    openPreviewSurface(router, { sectionId: "pg001_sec001", href: null })
    navigate.mockClear()
    closePreviewSurface(router)
    expect(back).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledTimes(1)
    const call = navigate.mock.calls[0]?.[0] as { to: string; replace: boolean; search: (previous: Record<string, unknown>) => Record<string, unknown> }
    expect(call.to).toBe("/pipeline/book/pages/pg001")
    expect(call.replace).toBe(true)
    expect(call.search({ preview: "section:pg002_sec001", lang: "en" })).toEqual({ lang: "en" })
  })
})
